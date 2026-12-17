import type { CaptureState, SessionState } from "../../application";
import type {
  AssetReference,
  Block,
  Diagnostic,
  DocumentHeader,
  StyleDefinition,
} from "../../document";

export const STORAGE_DB_NAME = "gpt-to-pdf-storage" as const;
export const STORAGE_DB_VERSION = 1 as const;

export type StorageFaultMode = "QuotaExceededError" | "AbortError";

export type StorageErrorCode =
  | "db-not-open"
  | "db-open-failed"
  | "session-not-found"
  | "session-not-active"
  | "session-unavailable"
  | "unauthorized-session-access"
  | "job-not-found"
  | "document-not-found"
  | "document-not-finalized"
  | "snapshot-immutable"
  | "invalid-chunk"
  | "invalid-asset"
  | "invalid-header"
  | "conflicting-or-stale-sequence"
  | "out-of-order-sequence"
  | "duplicate-block-id"
  | "non-monotonic-source-order"
  | "conflicting-asset-id"
  | "asset-integrity-mismatch"
  | "unresolved-asset-reference"
  | "unresolved-style-reference"
  | "incomplete-coverage-mismatch"
  | "corrupted-record"
  | "unsupported-schema-version"
  | "operation-aborted"
  | "quota-exceeded"
  | "transaction-aborted";

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly detail?: string;

  constructor(code: StorageErrorCode, message: string, detail?: string) {
    super(message);
    this.name = "StorageError";
    this.code = code;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

export type StoredSessionRecord = {
  sessionId: string;
  ownerId: string;
  state: SessionState;
  createdAt: number;
  updatedAt: number;
};

export type StoredJobRecord = {
  sessionId: string;
  jobId: string;
  documentId: string;
  captureState: CaptureState;
  source?: {
    tabId: number;
    documentId: string;
    origin: string;
    scope: "entire" | "main" | "selection" | "messages";
  };
  createdAt: number;
  updatedAt: number;
};

export type StoredDocumentRecord = {
  sessionId: string;
  documentId: string;
  finalized: boolean;
  header: DocumentHeader;
  styles: StyleDefinition[];
  chunkCount: number;
  finalizedAt: number;
};

export type StoredChunkRecord = {
  sessionId: string;
  documentId: string;
  sequence: number;
  digest: string;
  blocks: Block[];
  persistedAt: number;
};

export type StoredBlockIdRecord = {
  sessionId: string;
  documentId: string;
  blockId: string;
  sequence: number;
};

export type StoredAssetRecord = {
  sessionId: string;
  documentId: string;
  assetId: string;
  ref: AssetReference;
  sha256: string;
  blob: Blob;
  persistedAt: number;
};

export type StoredCheckpointRecord = {
  sessionId: string;
  documentId: string;
  jobId: string;
  lastSequence: number;
  lastChunkDigest?: string;
  lastSourceOrder: number;
  chunkCount: number;
  blockCount: number;
  pendingAssetIds: string[];
  referencedStyleIds: string[];
  updatedAt: number;
};

export type StoredDiagnosticRecord = {
  sessionId: string;
  documentId: string;
  id: number;
  diagnostic: Diagnostic;
  persistedAt: number;
};

export type PersistentReaderStats = {
  chunksRead: number;
  maxConcurrentChunksLoaded: number;
  assetsRead: number;
  usedGetAll: boolean;
};
