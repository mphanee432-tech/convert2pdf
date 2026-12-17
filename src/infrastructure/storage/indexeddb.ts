import {
  classifySequence,
  createChunkAck,
  transitionCaptureState,
  transitionSessionState as validateSessionTransition,
} from "../../application";
import type {
  CaptureState,
  ExtensionMessage,
  SessionState,
} from "../../application";
import {
  assetReferenceSchema,
  diagnosticSchema,
  documentHeaderSchema,
  styleDefinitionSchema,
} from "../../document";
import type {
  AssetReference,
  Diagnostic,
  DocumentHeader,
  StyleDefinition,
} from "../../document";
import {
  inspectChunkInvariants,
  sha256HexFromBlob,
  sha256HexFromText,
} from "./invariants";
import { STORAGE_DB_NAME, STORAGE_DB_VERSION, StorageError } from "./types";
import type {
  StorageFaultMode,
  StoredAssetRecord,
  StoredBlockIdRecord,
  StoredCheckpointRecord,
  StoredChunkRecord,
  StoredDiagnosticRecord,
  StoredDocumentRecord,
  StoredJobRecord,
  StoredSessionRecord,
} from "./types";

const ALL_STORES = [
  "sessions",
  "jobs",
  "documents",
  "chunks",
  "blockIds",
  "assets",
  "checkpoints",
  "diagnostics",
] as const;

export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

function mapTransactionError(err: unknown): StorageError {
  if (err instanceof StorageError) return err;
  if (err instanceof DOMException && err.name === "QuotaExceededError") {
    return new StorageError(
      "quota-exceeded",
      "Local storage quota exceeded; transaction rolled back.",
    );
  }
  return new StorageError(
    "transaction-aborted",
    "IndexedDB transaction aborted without committing.",
  );
}

async function deleteBySessionCursor(
  store: IDBObjectStore,
  sessionId: string,
): Promise<number> {
  let deleted = 0;
  const index = store.index("bySession");
  const range = IDBKeyRange.only(sessionId);
  await new Promise<void>((resolve, reject) => {
    const req = index.openKeyCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      store.delete(cursor.primaryKey);
      deleted++;
      cursor.continue();
    };
    req.onerror = () =>
      reject(req.error ?? new Error("Cursor deletion failed"));
  });
  return deleted;
}

export class NativeDocumentStore {
  private readonly dbName: string;
  private readonly idb: IDBFactory;
  private db: IDBDatabase | null = null;

  constructor(options?: { dbName?: string; idb?: IDBFactory }) {
    this.dbName = options?.dbName ?? STORAGE_DB_NAME;
    this.idb = options?.idb ?? indexedDB;
  }

  async open(): Promise<void> {
    if (this.db) return;
    try {
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = this.idb.open(this.dbName, STORAGE_DB_VERSION);
        opening.onupgradeneeded = () => {
          const db = opening.result;
          if (!db.objectStoreNames.contains("sessions")) {
            db.createObjectStore("sessions", { keyPath: "sessionId" });
          }
          if (!db.objectStoreNames.contains("jobs")) {
            const store = db.createObjectStore("jobs", {
              keyPath: ["sessionId", "jobId"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
          }
          if (!db.objectStoreNames.contains("documents")) {
            const store = db.createObjectStore("documents", {
              keyPath: ["sessionId", "documentId"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
          }
          if (!db.objectStoreNames.contains("chunks")) {
            const store = db.createObjectStore("chunks", {
              keyPath: ["sessionId", "documentId", "sequence"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
            store.createIndex("byDocument", ["sessionId", "documentId"], {
              unique: false,
            });
          }
          if (!db.objectStoreNames.contains("blockIds")) {
            const store = db.createObjectStore("blockIds", {
              keyPath: ["sessionId", "documentId", "blockId"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
            store.createIndex("byDocument", ["sessionId", "documentId"], {
              unique: false,
            });
          }
          if (!db.objectStoreNames.contains("assets")) {
            const store = db.createObjectStore("assets", {
              keyPath: ["sessionId", "documentId", "assetId"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
            store.createIndex("byDocument", ["sessionId", "documentId"], {
              unique: false,
            });
          }
          if (!db.objectStoreNames.contains("checkpoints")) {
            const store = db.createObjectStore("checkpoints", {
              keyPath: ["sessionId", "documentId"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
          }
          if (!db.objectStoreNames.contains("diagnostics")) {
            const store = db.createObjectStore("diagnostics", {
              keyPath: ["sessionId", "documentId", "id"],
            });
            store.createIndex("bySession", "sessionId", { unique: false });
            store.createIndex("byDocument", ["sessionId", "documentId"], {
              unique: false,
            });
          }
        };
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () =>
          reject(opening.error ?? new Error("IndexedDB open failed"));
        opening.onblocked = () => reject(new Error("IndexedDB open blocked"));
      });
    } catch {
      throw new StorageError(
        "db-open-failed",
        "Unable to open extension-origin IndexedDB database.",
      );
    }
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  getDatabase(): IDBDatabase {
    if (!this.db) {
      throw new StorageError("db-not-open", "Storage database is not open.");
    }
    return this.db;
  }

  async createSessionAndJob(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    documentId: string;
    source?: StoredJobRecord["source"];
    now: number;
  }): Promise<{
    session: StoredSessionRecord;
    job: StoredJobRecord;
    checkpoint: StoredCheckpointRecord;
  }> {
    const db = this.getDatabase();
    const session: StoredSessionRecord = {
      sessionId: input.sessionId,
      ownerId: input.ownerId,
      state: "active",
      createdAt: input.now,
      updatedAt: input.now,
    };
    const job: StoredJobRecord = {
      sessionId: input.sessionId,
      jobId: input.jobId,
      documentId: input.documentId,
      captureState: "capturing",
      ...(input.source && { source: input.source }),
      createdAt: input.now,
      updatedAt: input.now,
    };
    const checkpoint: StoredCheckpointRecord = {
      sessionId: input.sessionId,
      documentId: input.documentId,
      jobId: input.jobId,
      lastSequence: -1,
      lastSourceOrder: -1,
      chunkCount: 0,
      blockCount: 0,
      pendingAssetIds: [],
      referencedStyleIds: [],
      updatedAt: input.now,
    };

    try {
      const tx = db.transaction(
        ["sessions", "jobs", "checkpoints"],
        "readwrite",
      );
      tx.objectStore("sessions").add(session);
      tx.objectStore("jobs").add(job);
      tx.objectStore("checkpoints").add(checkpoint);
      await idbTxDone(tx);
      return { session, job, checkpoint };
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async getSessionJob(sessionId: string, ownerId: string) {
    const tx = this.getDatabase().transaction(["sessions", "jobs"], "readonly");
    const session: StoredSessionRecord | undefined = await idbRequest(
      tx.objectStore("sessions").get(sessionId),
    );
    const job: StoredJobRecord | undefined =
      session?.ownerId === ownerId
        ? await idbRequest(
            tx.objectStore("jobs").index("bySession").get(sessionId),
          )
        : undefined;
    await idbTxDone(tx);
    return session && job ? { session, job } : undefined;
  }

  async *ownedSessions(ownerId: string): AsyncIterable<StoredSessionRecord> {
    let after: string | undefined;
    for (;;) {
      const tx = this.getDatabase().transaction("sessions", "readonly");
      const cursor = await idbRequest(
        tx
          .objectStore("sessions")
          .openCursor(
            after === undefined
              ? undefined
              : IDBKeyRange.lowerBound(after, true),
          ),
      );
      const session: StoredSessionRecord | undefined = cursor?.value;
      await idbTxDone(tx);
      if (!session) return;
      after = session.sessionId;
      if (session.ownerId === ownerId) yield session;
    }
  }

  async appendChunkAtomic(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    documentId: string;
    sequence: number;
    chunk: unknown;
    chunkDigest?: string;
    now: number;
    signal?: AbortSignal;
    injectFault?: StorageFaultMode;
  }): Promise<Extract<ExtensionMessage, { type: "capture:chunk-ack" }>> {
    if (input.signal?.aborted) {
      throw new StorageError(
        "operation-aborted",
        "Chunk persistence aborted due to session cancellation.",
      );
    }
    // Perform all UDM validation and SHA-256 hashing BEFORE opening the IDB transaction.
    const summary = inspectChunkInvariants(input.chunk);
    const computedDigest = await sha256HexFromText(
      JSON.stringify(summary.chunk),
    );
    if (input.signal?.aborted) {
      throw new StorageError(
        "operation-aborted",
        "Chunk persistence aborted after hashing due to session cancellation.",
      );
    }
    if (
      input.chunkDigest !== undefined &&
      input.chunkDigest !== computedDigest
    ) {
      throw new StorageError(
        "invalid-chunk",
        "Supplied chunk digest does not match chunk payload.",
        "storage-invariants capture:chunk chunk-digest-mismatch",
      );
    }

    const db = this.getDatabase();
    const tx = db.transaction(
      ["sessions", "jobs", "chunks", "blockIds", "assets", "checkpoints"],
      "readwrite",
    );

    let isDuplicate = false;
    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      if (session.state !== "active") {
        tx.abort();
        throw new StorageError("session-not-active", "Session is not active.");
      }

      const job = (await idbRequest(
        tx.objectStore("jobs").get([input.sessionId, input.jobId]),
      )) as StoredJobRecord | undefined;
      if (!job || job.documentId !== input.documentId) {
        tx.abort();
        throw new StorageError(
          "job-not-found",
          "Capture job does not match session or document.",
        );
      }
      if (job.captureState !== "capturing" && job.captureState !== "waiting") {
        tx.abort();
        throw new StorageError(
          "snapshot-immutable",
          "Document cannot accept chunks after finalization or cancellation.",
        );
      }

      const checkpoint = (await idbRequest(
        tx.objectStore("checkpoints").get([input.sessionId, input.documentId]),
      )) as StoredCheckpointRecord | undefined;
      if (!checkpoint) {
        tx.abort();
        throw new StorageError(
          "corrupted-record",
          "Checkpoint record is missing for active document.",
        );
      }

      const seqClass = classifySequence(
        input.sequence,
        checkpoint.lastSequence,
        computedDigest,
        checkpoint.lastChunkDigest,
      );
      if (seqClass === "idempotent-retry") {
        isDuplicate = true;
      } else if (seqClass === "conflicting-or-stale-duplicate") {
        tx.abort();
        throw new StorageError(
          "conflicting-or-stale-sequence",
          "Chunk sequence is stale or conflicts with persisted payload.",
        );
      } else if (seqClass === "out-of-order-gap") {
        tx.abort();
        throw new StorageError(
          "out-of-order-sequence",
          "Chunk sequence arrived out of order.",
        );
      } else {
        if (summary.firstSourceOrder <= checkpoint.lastSourceOrder) {
          tx.abort();
          throw new StorageError(
            "non-monotonic-source-order",
            "Chunk violates document-wide strictly increasing sourceOrder.",
          );
        }

        const blockIdsStore = tx.objectStore("blockIds");
        for (const blockId of summary.blockIds) {
          const existing = await idbRequest(
            blockIdsStore.get([input.sessionId, input.documentId, blockId]),
          );
          if (existing) {
            tx.abort();
            throw new StorageError(
              "duplicate-block-id",
              "Block identity already exists in a previous chunk.",
            );
          }
          blockIdsStore.add({
            sessionId: input.sessionId,
            documentId: input.documentId,
            blockId,
            sequence: input.sequence,
          } satisfies StoredBlockIdRecord);
        }

        const pendingAssets = new Set(checkpoint.pendingAssetIds);
        const assetsStore = tx.objectStore("assets");
        for (const assetId of summary.referencedAssetIds) {
          const exists = await idbRequest(
            assetsStore.get([input.sessionId, input.documentId, assetId]),
          );
          if (!exists) {
            pendingAssets.add(assetId);
          }
        }

        const referencedStyles = new Set(checkpoint.referencedStyleIds);
        for (const styleId of summary.referencedStyleIds) {
          referencedStyles.add(styleId);
        }

        tx.objectStore("chunks").add({
          sessionId: input.sessionId,
          documentId: input.documentId,
          sequence: input.sequence,
          digest: computedDigest,
          blocks: summary.chunk.blocks,
          persistedAt: input.now,
        } satisfies StoredChunkRecord);

        tx.objectStore("checkpoints").put({
          ...checkpoint,
          lastSequence: input.sequence,
          lastChunkDigest: computedDigest,
          lastSourceOrder: summary.lastSourceOrder,
          chunkCount: checkpoint.chunkCount + 1,
          blockCount: checkpoint.blockCount + summary.blockIds.length,
          pendingAssetIds: Array.from(pendingAssets),
          referencedStyleIds: Array.from(referencedStyles),
          updatedAt: input.now,
        } satisfies StoredCheckpointRecord);

        tx.objectStore("jobs").put({
          ...job,
          updatedAt: input.now,
        } satisfies StoredJobRecord);

        tx.objectStore("sessions").put({
          ...session,
          updatedAt: input.now,
        } satisfies StoredSessionRecord);
      }

      if (input.signal?.aborted) {
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          "operation-aborted",
          "Chunk persistence aborted before commit due to session cancellation.",
        );
      }

      if (input.injectFault) {
        const fault = input.injectFault;
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          fault === "QuotaExceededError"
            ? "quota-exceeded"
            : "transaction-aborted",
          `Simulated ${fault}; transaction rolled back.`,
        );
      }

      await idbTxDone(tx);
    } catch (err) {
      throw mapTransactionError(err);
    }

    return createChunkAck({
      sessionId: input.sessionId,
      jobId: input.jobId,
      documentId: input.documentId,
      sequence: input.sequence,
      stage: "persisted",
      duplicate: isDuplicate,
    });
  }

  async storeAsset(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    documentId: string;
    ref: AssetReference;
    blob: Blob;
    now: number;
    signal?: AbortSignal;
    injectFault?: StorageFaultMode;
  }): Promise<{
    assetId: string;
    bytes: number;
    mime: string;
    sha256: string;
  }> {
    if (input.signal?.aborted) {
      throw new StorageError(
        "operation-aborted",
        "Asset persistence aborted due to session cancellation.",
      );
    }
    // Validate AssetReference and compute SHA-256 BEFORE opening the IDB transaction.
    const parsedRef = assetReferenceSchema.safeParse(input.ref);
    if (!parsedRef.success) {
      throw new StorageError(
        "invalid-asset",
        "Asset reference failed strict schema validation.",
      );
    }
    const ref = parsedRef.data;
    if (input.blob.size !== ref.bytes) {
      throw new StorageError(
        "asset-integrity-mismatch",
        "Asset byte length does not match declared metadata.",
      );
    }
    if (input.blob.type && input.blob.type !== ref.mime) {
      throw new StorageError(
        "asset-integrity-mismatch",
        "Asset MIME type does not match declared metadata.",
      );
    }
    const sha256 = await sha256HexFromBlob(input.blob);
    if (input.signal?.aborted) {
      throw new StorageError(
        "operation-aborted",
        "Asset persistence aborted during hashing due to session cancellation.",
      );
    }
    if (ref.sha256 !== undefined && ref.sha256 !== sha256) {
      throw new StorageError(
        "asset-integrity-mismatch",
        "Supplied asset SHA-256 checksum does not match binary payload.",
      );
    }
    const verifiedRef: AssetReference = { ...ref, sha256 };

    const db = this.getDatabase();
    const tx = db.transaction(
      ["sessions", "jobs", "assets", "checkpoints"],
      "readwrite",
    );

    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      if (session.state !== "active") {
        tx.abort();
        throw new StorageError("session-not-active", "Session is not active.");
      }

      const job = (await idbRequest(
        tx.objectStore("jobs").get([input.sessionId, input.jobId]),
      )) as StoredJobRecord | undefined;
      if (!job || job.documentId !== input.documentId) {
        tx.abort();
        throw new StorageError(
          "job-not-found",
          "Capture job does not match session or document.",
        );
      }
      if (job.captureState !== "capturing" && job.captureState !== "waiting") {
        tx.abort();
        throw new StorageError(
          "snapshot-immutable",
          "Assets cannot be added after finalization or cancellation.",
        );
      }

      const assetsStore = tx.objectStore("assets");
      const existing = (await idbRequest(
        assetsStore.get([input.sessionId, input.documentId, ref.id]),
      )) as StoredAssetRecord | undefined;
      if (existing) {
        if (
          existing.sha256 !== sha256 ||
          existing.ref.bytes !== verifiedRef.bytes ||
          existing.ref.mime !== verifiedRef.mime
        ) {
          tx.abort();
          throw new StorageError(
            "conflicting-asset-id",
            "Asset identity already exists with conflicting binary content.",
          );
        }
      } else {
        assetsStore.add({
          sessionId: input.sessionId,
          documentId: input.documentId,
          assetId: ref.id,
          ref: verifiedRef,
          sha256,
          blob: input.blob,
          persistedAt: input.now,
        } satisfies StoredAssetRecord);
      }

      const checkpoint = (await idbRequest(
        tx.objectStore("checkpoints").get([input.sessionId, input.documentId]),
      )) as StoredCheckpointRecord | undefined;
      if (checkpoint && checkpoint.pendingAssetIds.includes(ref.id)) {
        tx.objectStore("checkpoints").put({
          ...checkpoint,
          pendingAssetIds: checkpoint.pendingAssetIds.filter(
            (id) => id !== ref.id,
          ),
          updatedAt: input.now,
        } satisfies StoredCheckpointRecord);
      }

      tx.objectStore("sessions").put({
        ...session,
        updatedAt: input.now,
      } satisfies StoredSessionRecord);

      if (input.signal?.aborted) {
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          "operation-aborted",
          "Asset persistence aborted before commit due to session cancellation.",
        );
      }

      if (input.injectFault) {
        const fault = input.injectFault;
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          fault === "QuotaExceededError"
            ? "quota-exceeded"
            : "transaction-aborted",
          `Simulated ${fault}; asset transaction rolled back.`,
        );
      }

      await idbTxDone(tx);
      return {
        assetId: ref.id,
        bytes: input.blob.size,
        mime: verifiedRef.mime,
        sha256,
      };
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async finalizeDocument(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    documentId: string;
    finalSequence: number;
    header: DocumentHeader;
    styles?: StyleDefinition[];
    diagnostics?: Diagnostic[];
    targetState?: "ready" | "incomplete";
    now: number;
    signal?: AbortSignal;
  }): Promise<StoredDocumentRecord> {
    if (input.signal?.aborted) {
      throw new StorageError(
        "operation-aborted",
        "Document finalization aborted due to session cancellation.",
      );
    }
    const parsedHeader = documentHeaderSchema.safeParse(input.header);
    if (!parsedHeader.success || parsedHeader.data.id !== input.documentId) {
      throw new StorageError(
        "invalid-header",
        "Document header failed strict schema or document identity validation.",
      );
    }
    const styles: StyleDefinition[] = [];
    const declaredStyleIds = new Set<string>();
    for (const style of input.styles ?? []) {
      const parsedStyle = styleDefinitionSchema.safeParse(style);
      if (!parsedStyle.success || declaredStyleIds.has(parsedStyle.data.id)) {
        throw new StorageError(
          "invalid-header",
          "Style definitions failed validation or contain duplicate IDs.",
        );
      }
      declaredStyleIds.add(parsedStyle.data.id);
      styles.push(parsedStyle.data);
    }
    const diagnostics: Diagnostic[] = [];
    for (const diag of input.diagnostics ?? []) {
      const parsedDiag = diagnosticSchema.safeParse(diag);
      if (!parsedDiag.success) {
        throw new StorageError(
          "invalid-header",
          "Diagnostic entry failed strict schema validation.",
        );
      }
      diagnostics.push(parsedDiag.data);
    }

    const desiredState: "ready" | "incomplete" = input.targetState ?? "ready";
    if (
      desiredState === "ready" &&
      parsedHeader.data.coverage === "incomplete"
    ) {
      throw new StorageError(
        "incomplete-coverage-mismatch",
        "Incomplete capture coverage cannot be finalized as ready.",
      );
    }

    const db = this.getDatabase();
    const tx = db.transaction(
      ["sessions", "jobs", "documents", "checkpoints", "diagnostics"],
      "readwrite",
    );

    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      if (session.state !== "active") {
        tx.abort();
        throw new StorageError("session-not-active", "Session is not active.");
      }

      const job = (await idbRequest(
        tx.objectStore("jobs").get([input.sessionId, input.jobId]),
      )) as StoredJobRecord | undefined;
      if (!job || job.documentId !== input.documentId) {
        tx.abort();
        throw new StorageError(
          "job-not-found",
          "Capture job does not match session or document.",
        );
      }

      // Enforce state transition (capturing -> validating -> ready/incomplete).
      const toValidating =
        job.captureState === "capturing"
          ? transitionCaptureState(job.captureState, "validating")
          : { ok: true as const, state: job.captureState, idempotent: false };
      if (!toValidating.ok) {
        tx.abort();
        throw new StorageError(
          "snapshot-immutable",
          "Capture job cannot be finalized from its current state.",
        );
      }
      const toTerminal = transitionCaptureState(
        toValidating.state,
        desiredState,
      );
      if (!toTerminal.ok) {
        tx.abort();
        throw new StorageError(
          "snapshot-immutable",
          "Capture job cannot transition to requested terminal state.",
        );
      }

      const checkpoint = (await idbRequest(
        tx.objectStore("checkpoints").get([input.sessionId, input.documentId]),
      )) as StoredCheckpointRecord | undefined;
      if (
        !checkpoint ||
        checkpoint.chunkCount === 0 ||
        checkpoint.lastSequence !== input.finalSequence
      ) {
        tx.abort();
        throw new StorageError(
          "out-of-order-sequence",
          "Final sequence does not match persisted checkpoint.",
        );
      }
      if (checkpoint.pendingAssetIds.length > 0) {
        tx.abort();
        throw new StorageError(
          "unresolved-asset-reference",
          "Cannot finalize document with unresolved pending asset references.",
        );
      }
      for (const styleId of checkpoint.referencedStyleIds) {
        if (!declaredStyleIds.has(styleId)) {
          tx.abort();
          throw new StorageError(
            "unresolved-style-reference",
            "Cannot finalize document with unresolved style references.",
          );
        }
      }

      const docRecord: StoredDocumentRecord = {
        sessionId: input.sessionId,
        documentId: input.documentId,
        finalized: true,
        header: parsedHeader.data,
        styles,
        chunkCount: checkpoint.chunkCount,
        finalizedAt: input.now,
      };
      tx.objectStore("documents").put(docRecord);
      tx.objectStore("jobs").put({
        ...job,
        captureState: desiredState,
        updatedAt: input.now,
      } satisfies StoredJobRecord);

      const diagStore = tx.objectStore("diagnostics");
      diagnostics.forEach((diagnostic, idx) => {
        diagStore.put({
          sessionId: input.sessionId,
          documentId: input.documentId,
          id: idx + 1,
          diagnostic,
          persistedAt: input.now,
        } satisfies StoredDiagnosticRecord);
      });

      tx.objectStore("sessions").put({
        ...session,
        updatedAt: input.now,
      } satisfies StoredSessionRecord);

      if (input.signal?.aborted) {
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          "operation-aborted",
          "Document finalization aborted before commit due to session cancellation.",
        );
      }

      await idbTxDone(tx);
      return docRecord;
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async transitionJobState(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    nextState: CaptureState;
    now: number;
  }): Promise<StoredJobRecord> {
    const db = this.getDatabase();
    const tx = db.transaction(["sessions", "jobs"], "readwrite");
    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      if (session.state === "expired" || session.state === "closed") {
        tx.abort();
        throw new StorageError(
          "session-not-active",
          "Session is terminal and cannot accept job transitions.",
        );
      }
      if (
        session.state === "closing" &&
        input.nextState !== "cancelled" &&
        input.nextState !== "failed"
      ) {
        tx.abort();
        throw new StorageError(
          "session-not-active",
          "Closing session only permits cancelled or failed job transitions.",
        );
      }
      const job = (await idbRequest(
        tx.objectStore("jobs").get([input.sessionId, input.jobId]),
      )) as StoredJobRecord | undefined;
      if (!job) {
        tx.abort();
        throw new StorageError("job-not-found", "Capture job does not exist.");
      }
      const next = transitionCaptureState(job.captureState, input.nextState);
      if (!next.ok) {
        tx.abort();
        throw new StorageError("snapshot-immutable", next.message);
      }
      const updated: StoredJobRecord = {
        ...job,
        captureState: next.state,
        updatedAt: input.now,
      };
      tx.objectStore("jobs").put(updated);
      tx.objectStore("sessions").put({
        ...session,
        updatedAt: input.now,
      } satisfies StoredSessionRecord);
      await idbTxDone(tx);
      return updated;
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async transitionSessionState(input: {
    sessionId: string;
    ownerId: string;
    nextState: SessionState;
    now: number;
  }): Promise<StoredSessionRecord> {
    const db = this.getDatabase();
    const tx = db.transaction(["sessions"], "readwrite");
    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      const next = validateSessionTransition(session.state, input.nextState);
      if (!next.ok) {
        tx.abort();
        throw new StorageError("session-not-active", next.message);
      }
      const updated: StoredSessionRecord = {
        ...session,
        state: next.state,
        updatedAt: input.now,
      };
      tx.objectStore("sessions").put(updated);
      await idbTxDone(tx);
      return updated;
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async touchSessionActivity(input: {
    sessionId: string;
    ownerId: string;
    now: number;
  }): Promise<StoredSessionRecord> {
    const db = this.getDatabase();
    const tx = db.transaction(["sessions"], "readwrite");
    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        tx.abort();
        throw new StorageError("session-not-found", "Session does not exist.");
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }
      if (session.state !== "active") {
        tx.abort();
        throw new StorageError("session-not-active", "Session is not active.");
      }
      const updated: StoredSessionRecord = {
        ...session,
        updatedAt: Math.max(session.updatedAt, input.now),
      };
      tx.objectStore("sessions").put(updated);
      await idbTxDone(tx);
      return updated;
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async sweepExpiredSessionsAtomic(input: {
    now: number;
    maxInactivityMs: number;
    busySessionIds?: ReadonlySet<string>;
  }): Promise<{ sweptSessionIds: string[]; remainingSessionIds: string[] }> {
    const db = this.getDatabase();
    const tx = db.transaction([...ALL_STORES], "readwrite");
    const sessionsStore = tx.objectStore("sessions");
    const busy = input.busySessionIds ?? new Set<string>();
    const eligible: StoredSessionRecord[] = [];
    const remainingSessionIds: string[] = [];

    try {
      await new Promise<void>((resolve, reject) => {
        const req = sessionsStore.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const session = cursor.value as StoredSessionRecord;
          const inactiveMs = input.now - session.updatedAt;
          const isInterruptedCleanup = session.state === "closing";
          const isExpired =
            !busy.has(session.sessionId) &&
            (isInterruptedCleanup || inactiveMs >= input.maxInactivityMs);
          if (isExpired) {
            eligible.push(session);
          } else {
            remainingSessionIds.push(session.sessionId);
          }
          cursor.continue();
        };
        req.onerror = () =>
          reject(req.error ?? new Error("Session expiry cursor failed"));
      });

      const sweptSessionIds: string[] = [];
      for (const session of eligible) {
        sessionsStore.put({
          ...session,
          state: session.state === "closing" ? "closed" : "expired",
          updatedAt: input.now,
        } satisfies StoredSessionRecord);

        for (const storeName of ALL_STORES) {
          if (storeName === "sessions") continue;
          await deleteBySessionCursor(
            tx.objectStore(storeName),
            session.sessionId,
          );
        }
        sessionsStore.delete(session.sessionId);
        sweptSessionIds.push(session.sessionId);
      }

      await idbTxDone(tx);
      return { sweptSessionIds, remainingSessionIds };
    } catch (err) {
      throw mapTransactionError(err);
    }
  }

  async getCheckpoint(input: {
    sessionId: string;
    ownerId: string;
    documentId: string;
  }): Promise<StoredCheckpointRecord> {
    const db = this.getDatabase();
    const tx = db.transaction(["sessions", "checkpoints"], "readonly");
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
    const checkpoint = (await idbRequest(
      tx.objectStore("checkpoints").get([input.sessionId, input.documentId]),
    )) as StoredCheckpointRecord | undefined;
    await idbTxDone(tx);
    if (!checkpoint) {
      throw new StorageError(
        "document-not-found",
        "Checkpoint does not exist.",
      );
    }
    return checkpoint;
  }

  async deleteSession(input: {
    sessionId: string;
    ownerId: string;
    injectFault?: StorageFaultMode;
  }): Promise<{ deleted: boolean; recordsRemoved: number }> {
    const db = this.getDatabase();
    const tx = db.transaction([...ALL_STORES], "readwrite");
    try {
      const session = (await idbRequest(
        tx.objectStore("sessions").get(input.sessionId),
      )) as StoredSessionRecord | undefined;
      if (!session) {
        await idbTxDone(tx);
        return { deleted: false, recordsRemoved: 0 };
      }
      if (session.ownerId !== input.ownerId) {
        tx.abort();
        throw new StorageError(
          "unauthorized-session-access",
          "Caller does not own target session.",
        );
      }

      let removed = 0;
      for (const storeName of ALL_STORES) {
        if (storeName === "sessions") continue;
        removed += await deleteBySessionCursor(
          tx.objectStore(storeName),
          input.sessionId,
        );
      }
      tx.objectStore("sessions").delete(input.sessionId);
      removed += 1;

      if (input.injectFault) {
        const fault = input.injectFault;
        tx.abort();
        await idbTxDone(tx).catch(() => {});
        throw new StorageError(
          fault === "QuotaExceededError"
            ? "quota-exceeded"
            : "transaction-aborted",
          `Simulated ${fault}; session deletion rolled back.`,
        );
      }

      await idbTxDone(tx);
      return { deleted: true, recordsRemoved: removed };
    } catch (err) {
      throw mapTransactionError(err);
    }
  }
}
