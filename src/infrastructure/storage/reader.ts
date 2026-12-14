import {
  UDM_SCHEMA_VERSION,
  assetReferenceSchema,
  diagnosticSchema,
  documentHeaderSchema,
  parseDocumentChunk,
  styleDefinitionSchema,
} from "../../document";
import type {
  AssetReference,
  Block,
  Diagnostic,
  DocumentReader,
  StyleDefinition,
} from "../../document";
import { idbRequest, idbTxDone } from "./indexeddb";
import type { NativeDocumentStore } from "./indexeddb";
import { sha256HexFromBlob } from "./invariants";
import { StorageError } from "./types";
import type {
  PersistentReaderStats,
  StoredAssetRecord,
  StoredChunkRecord,
  StoredDiagnosticRecord,
  StoredDocumentRecord,
  StoredSessionRecord,
} from "./types";

function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(Object.getOwnPropertyDescriptor(value, key)?.value);
    }
  }
  return value;
}

async function readMetadataByCursor<T>(
  store: IDBObjectStore,
  sessionId: string,
  documentId: string,
  mapValue: (value: unknown) => T,
): Promise<T[]> {
  const results: T[] = [];
  const index = store.index("byDocument");
  const range = IDBKeyRange.only([sessionId, documentId]);
  await new Promise<void>((resolve, reject) => {
    const req = index.openCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      try {
        results.push(mapValue(cursor.value));
      } catch (err) {
        reject(err);
        return;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error ?? new Error("Cursor read failed"));
  });
  return results;
}

export async function openPersistentDocumentReader(
  store: NativeDocumentStore,
  input: {
    sessionId: string;
    ownerId: string;
    documentId: string;
    signal?: AbortSignal;
    stats?: PersistentReaderStats;
  },
): Promise<DocumentReader> {
  if (input.signal?.aborted) {
    throw new StorageError(
      "operation-aborted",
      "Document reader open aborted due to session cancellation.",
    );
  }
  const db = store.getDatabase();
  const tx = db.transaction(
    ["sessions", "documents", "assets", "diagnostics"],
    "readonly",
  );

  const session = (await idbRequest(
    tx.objectStore("sessions").get(input.sessionId),
  )) as StoredSessionRecord | undefined;
  if (!session) {
    throw new StorageError("session-not-found", "Session does not exist.");
  }
  if (session.ownerId !== input.ownerId) {
    throw new StorageError(
      "unauthorized-session-access",
      "Caller does not own target session.",
    );
  }
  if (session.state !== "active") {
    throw new StorageError(
      "session-unavailable",
      "Session is no longer available for reading.",
    );
  }

  const doc = (await idbRequest(
    tx.objectStore("documents").get([input.sessionId, input.documentId]),
  )) as StoredDocumentRecord | undefined;
  if (!doc) {
    throw new StorageError(
      "document-not-found",
      "Finalized document record not found.",
    );
  }
  if (!doc.finalized) {
    throw new StorageError(
      "document-not-finalized",
      "Document is not finalized and cannot be opened for reading.",
    );
  }
  if (doc.header?.schemaVersion !== UDM_SCHEMA_VERSION) {
    throw new StorageError(
      "unsupported-schema-version",
      "Stored document schema version is unsupported.",
    );
  }

  const parsedHeader = documentHeaderSchema.safeParse(doc.header);
  if (!parsedHeader.success || parsedHeader.data.id !== input.documentId) {
    throw new StorageError(
      "corrupted-record",
      "Persisted document header failed validation.",
    );
  }

  const validatedStyles: StyleDefinition[] = [];
  for (const style of doc.styles ?? []) {
    const parsedStyle = styleDefinitionSchema.safeParse(style);
    if (!parsedStyle.success) {
      throw new StorageError(
        "corrupted-record",
        "Persisted style definition failed validation.",
      );
    }
    validatedStyles.push(parsedStyle.data);
  }

  // Read asset references via cursor (metadata only; never load all Blobs via getAll()).
  const assetRefs = await readMetadataByCursor<AssetReference>(
    tx.objectStore("assets"),
    input.sessionId,
    input.documentId,
    (raw) => {
      const rec = raw as StoredAssetRecord;
      const parsed = assetReferenceSchema.safeParse(rec?.ref);
      if (!parsed.success) {
        throw new StorageError(
          "corrupted-record",
          "Persisted asset metadata failed validation.",
        );
      }
      return parsed.data;
    },
  );

  const diagnostics = await readMetadataByCursor<Diagnostic>(
    tx.objectStore("diagnostics"),
    input.sessionId,
    input.documentId,
    (raw) => {
      const rec = raw as StoredDiagnosticRecord;
      const parsed = diagnosticSchema.safeParse(rec?.diagnostic);
      if (!parsed.success) {
        throw new StorageError(
          "corrupted-record",
          "Persisted diagnostic record failed validation.",
        );
      }
      return parsed.data;
    },
  );

  await idbTxDone(tx);

  const frozenHeader = deepFreeze(structuredClone(parsedHeader.data));
  const frozenAssets = deepFreeze(structuredClone(assetRefs));
  const frozenDiagnostics = deepFreeze(structuredClone(diagnostics));
  const frozenStyles = deepFreeze(structuredClone(validatedStyles));
  const expectedChunkCount = doc.chunkCount;

  if (input.stats) {
    input.stats.usedGetAll = false;
  }

  return {
    header: frozenHeader,
    assets: frozenAssets,
    diagnostics: frozenDiagnostics,
    styles: frozenStyles,
    async *blocks(): AsyncIterable<Readonly<Block>> {
      let lastOrder = -1;
      for (let seq = 0; seq < expectedChunkCount; seq++) {
        if (input.signal?.aborted) {
          throw new StorageError(
            "operation-aborted",
            "Incremental document reading aborted due to session cancellation.",
          );
        }
        // Short-lived per-chunk readonly transaction prevents premature IDB auto-commit
        // across consumer awaits and bounds in-memory chunk footprint to 1 chunk at a time.
        const currentDb = store.getDatabase();
        const chunkTx = currentDb.transaction(
          ["sessions", "chunks"],
          "readonly",
        );
        const liveSession = (await idbRequest(
          chunkTx.objectStore("sessions").get(input.sessionId),
        )) as StoredSessionRecord | undefined;
        if (
          !liveSession ||
          liveSession.ownerId !== input.ownerId ||
          liveSession.state !== "active"
        ) {
          throw new StorageError(
            "session-unavailable",
            "Session became unavailable during incremental document reading.",
          );
        }

        const chunkRecord = (await idbRequest(
          chunkTx
            .objectStore("chunks")
            .get([input.sessionId, input.documentId, seq]),
        )) as StoredChunkRecord | undefined;
        await idbTxDone(chunkTx);

        if (!chunkRecord) {
          throw new StorageError(
            "corrupted-record",
            "Expected persisted chunk is missing.",
          );
        }

        let validatedChunk;
        try {
          validatedChunk = parseDocumentChunk({
            chunkIndex: chunkRecord.sequence,
            blocks: chunkRecord.blocks,
          });
        } catch {
          throw new StorageError(
            "corrupted-record",
            "Persisted chunk failed read-boundary validation.",
          );
        }

        if (input.stats) {
          input.stats.chunksRead += 1;
          if (input.stats.maxConcurrentChunksLoaded < 1) {
            input.stats.maxConcurrentChunksLoaded = 1;
          }
        }

        for (const block of validatedChunk.blocks) {
          if (input.signal?.aborted) {
            throw new StorageError(
              "operation-aborted",
              "Incremental document reading aborted before yielding block.",
            );
          }
          if (block.provenance.sourceOrder <= lastOrder) {
            throw new StorageError(
              "corrupted-record",
              "Persisted blocks violate monotonic sourceOrder.",
            );
          }
          lastOrder = block.provenance.sourceOrder;
          yield deepFreeze(structuredClone(block));
        }
      }
    },
    async getAsset(assetId: string): Promise<Blob | undefined> {
      if (input.signal?.aborted) {
        throw new StorageError(
          "operation-aborted",
          "Asset retrieval aborted due to session cancellation.",
        );
      }
      const currentDb = store.getDatabase();
      const assetTx = currentDb.transaction(["sessions", "assets"], "readonly");
      const liveSession = (await idbRequest(
        assetTx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (
        !liveSession ||
        liveSession.ownerId !== input.ownerId ||
        liveSession.state !== "active"
      ) {
        throw new StorageError(
          "session-unavailable",
          "Session is unavailable for asset retrieval.",
        );
      }

      const record = (await idbRequest(
        assetTx
          .objectStore("assets")
          .get([input.sessionId, input.documentId, assetId]),
      )) as StoredAssetRecord | undefined;
      await idbTxDone(assetTx);

      if (!record) return undefined;

      const parsedRef = assetReferenceSchema.safeParse(record.ref);
      if (!parsedRef.success || !(record.blob instanceof Blob)) {
        throw new StorageError(
          "corrupted-record",
          "Persisted asset record is corrupted.",
        );
      }
      if (record.blob.size !== parsedRef.data.bytes) {
        throw new StorageError(
          "asset-integrity-mismatch",
          "Persisted asset byte length mismatch.",
        );
      }
      if (record.blob.type && record.blob.type !== parsedRef.data.mime) {
        throw new StorageError(
          "asset-integrity-mismatch",
          "Persisted asset MIME mismatch.",
        );
      }

      // Verify SHA-256 integrity BEFORE returning binary content for use.
      const actualSha256 = await sha256HexFromBlob(record.blob);
      if (input.signal?.aborted) {
        throw new StorageError(
          "operation-aborted",
          "Asset retrieval aborted after integrity verification.",
        );
      }
      if (actualSha256 !== record.sha256) {
        throw new StorageError(
          "asset-integrity-mismatch",
          "Persisted asset failed SHA-256 integrity verification.",
        );
      }

      if (input.stats) {
        input.stats.assetsRead += 1;
      }
      return record.blob;
    },
  };
}
