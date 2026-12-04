import type { Block } from "../../src/poc-01/udm.ts";

export type SessionState = "capturing" | "ready" | "cancelled" | "failed";

export type SessionRecord = {
  sessionId: string;
  jobId: string;
  tabId: number;
  ownerToken: string;
  state: SessionState;
  lastSequence: number;
  chunkCount: number;
  assetCount: number;
  createdAt: number;
  updatedAt: number;
};

export type ChunkRecord = {
  sessionId: string;
  jobId: string;
  sequence: number;
  blocks: Block[];
};

export type AssetRecord = {
  sessionId: string;
  assetId: string;
  mime: string;
  bytes: number;
  sha256: string;
  blob: Blob;
};

export type DiagnosticRecord = {
  sessionId: string;
  id: number;
  code: string;
  severity: "info" | "warning" | "error";
  count: number;
  timestamp: number;
};

export type FaultMode = "QuotaExceededError" | "AbortError" | null;

const DB_NAME = "poc09-lifecycle";
const DB_VERSION = 1;
const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
export const DEFAULT_EXPIRY_MS = 24 * 60 * 60 * 1000;

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export class NativeLifecycleStore {
  private readonly locks = new Map<number, string>();
  private db: IDBDatabase | null = null;

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(DB_NAME, DB_VERSION);
      opening.onupgradeneeded = () => {
        const db = opening.result;
        if (!db.objectStoreNames.contains("sessions")) {
          db.createObjectStore("sessions", { keyPath: "sessionId" });
        }
        if (!db.objectStoreNames.contains("chunks")) {
          const store = db.createObjectStore("chunks", {
            keyPath: ["sessionId", "sequence"],
          });
          store.createIndex("bySession", "sessionId", { unique: false });
        }
        if (!db.objectStoreNames.contains("assets")) {
          const store = db.createObjectStore("assets", {
            keyPath: ["sessionId", "assetId"],
          });
          store.createIndex("bySession", "sessionId", { unique: false });
        }
        if (!db.objectStoreNames.contains("diagnostics")) {
          const store = db.createObjectStore("diagnostics", {
            keyPath: ["sessionId", "id"],
          });
          store.createIndex("bySession", "sessionId", { unique: false });
        }
      };
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () =>
        reject(opening.error ?? new Error("Failed to open IndexedDB"));
    });
  }

  private getDb(): IDBDatabase {
    if (!this.db) throw new Error("Store not opened");
    return this.db;
  }

  hasLock(tabId: number): boolean {
    return this.locks.has(tabId);
  }

  async createSession(input: {
    sessionId: string;
    jobId: string;
    tabId: number;
    ownerToken: string;
    now: number;
  }): Promise<SessionRecord> {
    if (this.locks.has(input.tabId)) {
      throw new Error("tab-lock-active");
    }
    const db = this.getDb();
    const record: SessionRecord = {
      sessionId: input.sessionId,
      jobId: input.jobId,
      tabId: input.tabId,
      ownerToken: input.ownerToken,
      state: "capturing",
      lastSequence: -1,
      chunkCount: 0,
      assetCount: 0,
      createdAt: input.now,
      updatedAt: input.now,
    };
    const tx = db.transaction(["sessions"], "readwrite");
    await req(tx.objectStore("sessions").add(record));
    await txDone(tx);
    this.locks.set(input.tabId, input.sessionId);
    return record;
  }

  async appendChunkAtomic(input: {
    sessionId: string;
    jobId: string;
    ownerToken: string;
    sequence: number;
    blocks: Block[];
    now: number;
    injectFault?: FaultMode;
  }): Promise<SessionRecord> {
    const db = this.getDb();
    const tx = db.transaction(["sessions", "chunks"], "readwrite");
    const sessions = tx.objectStore("sessions");
    const chunks = tx.objectStore("chunks");

    const session = (await req(sessions.get(input.sessionId))) as
      SessionRecord | undefined;
    if (!session) {
      tx.abort();
      throw new Error("session-not-found");
    }
    if (
      session.ownerToken !== input.ownerToken ||
      session.jobId !== input.jobId
    ) {
      tx.abort();
      throw new Error("unauthorized-session-access");
    }
    if (session.state !== "capturing") {
      tx.abort();
      throw new Error("snapshot-immutable-or-closed");
    }
    if (input.sequence !== session.lastSequence + 1) {
      tx.abort();
      throw new Error("duplicate-or-out-of-order-sequence");
    }

    chunks.add({
      sessionId: input.sessionId,
      jobId: input.jobId,
      sequence: input.sequence,
      blocks: input.blocks,
    } satisfies ChunkRecord);

    const updated: SessionRecord = {
      ...session,
      lastSequence: input.sequence,
      chunkCount: session.chunkCount + 1,
      updatedAt: input.now,
    };
    sessions.put(updated);

    if (input.injectFault) {
      const faultName = input.injectFault;
      tx.abort();
      await txDone(tx).catch(() => {});
      await this.recordDiagnostic({
        sessionId: input.sessionId,
        ownerToken: input.ownerToken,
        code:
          faultName === "QuotaExceededError"
            ? "simulated-quota-exceeded"
            : "simulated-transaction-aborted",
        severity: "error",
        count: 1,
        now: input.now,
      });
      throw new DOMException(`Simulated ${faultName}`, faultName);
    }

    await txDone(tx);
    return updated;
  }

  async storeAsset(input: {
    sessionId: string;
    ownerToken: string;
    assetId: string;
    mime: string;
    blob: Blob;
    now: number;
    injectFault?: FaultMode;
  }): Promise<{ assetId: string; bytes: number; sha256: string }> {
    if (!ALLOWED_IMAGE_MIME.has(input.mime)) {
      throw new Error("disallowed-asset-mime");
    }
    const sha256 = await sha256Hex(input.blob);
    const db = this.getDb();
    const tx = db.transaction(["sessions", "assets"], "readwrite");
    const sessions = tx.objectStore("sessions");
    const assets = tx.objectStore("assets");

    const session = (await req(sessions.get(input.sessionId))) as
      SessionRecord | undefined;
    if (!session || session.ownerToken !== input.ownerToken) {
      tx.abort();
      throw new Error("unauthorized-session-access");
    }
    if (session.state !== "capturing") {
      tx.abort();
      throw new Error("snapshot-immutable-or-closed");
    }

    assets.add({
      sessionId: input.sessionId,
      assetId: input.assetId,
      mime: input.mime,
      bytes: input.blob.size,
      sha256,
      blob: input.blob,
    } satisfies AssetRecord);
    sessions.put({
      ...session,
      assetCount: session.assetCount + 1,
      updatedAt: input.now,
    });

    if (input.injectFault) {
      const faultName = input.injectFault;
      tx.abort();
      await txDone(tx).catch(() => {});
      throw new DOMException(`Simulated ${faultName}`, faultName);
    }

    await txDone(tx);
    return { assetId: input.assetId, bytes: input.blob.size, sha256 };
  }

  async finalizeSession(input: {
    sessionId: string;
    ownerToken: string;
    now: number;
  }): Promise<SessionRecord> {
    const db = this.getDb();
    const tx = db.transaction(["sessions"], "readwrite");
    const sessions = tx.objectStore("sessions");
    const session = (await req(sessions.get(input.sessionId))) as
      SessionRecord | undefined;
    if (!session || session.ownerToken !== input.ownerToken) {
      tx.abort();
      throw new Error("unauthorized-session-access");
    }
    const ready: SessionRecord = {
      ...session,
      state: "ready",
      updatedAt: input.now,
    };
    sessions.put(ready);
    await txDone(tx);
    return ready;
  }

  async readSnapshot(input: {
    sessionId: string;
    ownerToken: string;
  }): Promise<{
    session: SessionRecord;
    chunks: ChunkRecord[];
    assets: Array<{
      assetId: string;
      mime: string;
      bytes: number;
      sha256: string;
      verified: boolean;
      blob: Blob;
    }>;
  }> {
    const db = this.getDb();
    const tx = db.transaction(["sessions", "chunks", "assets"], "readonly");
    const session = (await req(
      tx.objectStore("sessions").get(input.sessionId),
    )) as SessionRecord | undefined;
    if (!session) throw new Error("session-not-found");
    if (session.ownerToken !== input.ownerToken) {
      throw new Error("unauthorized-session-access");
    }
    const rawChunks = (await req(
      tx.objectStore("chunks").index("bySession").getAll(input.sessionId),
    )) as ChunkRecord[];
    const rawAssets = (await req(
      tx.objectStore("assets").index("bySession").getAll(input.sessionId),
    )) as AssetRecord[];
    await txDone(tx);

    rawChunks.sort((a, b) => a.sequence - b.sequence);
    const assets = await Promise.all(
      rawAssets.map(async (item) => {
        const actualHash = await sha256Hex(item.blob);
        return {
          assetId: item.assetId,
          mime: item.mime,
          bytes: item.bytes,
          sha256: item.sha256,
          verified:
            item.blob.size === item.bytes &&
            item.blob.type === item.mime &&
            actualHash === item.sha256,
          blob: item.blob,
        };
      }),
    );
    return { session, chunks: rawChunks, assets };
  }

  async recordDiagnostic(input: {
    sessionId: string;
    ownerToken: string;
    code: string;
    severity: "info" | "warning" | "error";
    count: number;
    now: number;
  }): Promise<void> {
    const db = this.getDb();
    const tx = db.transaction(["sessions", "diagnostics"], "readwrite");
    const session = (await req(
      tx.objectStore("sessions").get(input.sessionId),
    )) as SessionRecord | undefined;
    if (!session || session.ownerToken !== input.ownerToken) {
      tx.abort();
      throw new Error("unauthorized-session-access");
    }
    const existing = (await req(
      tx.objectStore("diagnostics").index("bySession").getAll(input.sessionId),
    )) as DiagnosticRecord[];
    tx.objectStore("diagnostics").add({
      sessionId: input.sessionId,
      id: existing.length + 1,
      code: input.code,
      severity: input.severity,
      count: input.count,
      timestamp: input.now,
    } satisfies DiagnosticRecord);
    await txDone(tx);
  }

  async getDiagnostics(input: {
    sessionId: string;
    ownerToken: string;
  }): Promise<DiagnosticRecord[]> {
    const db = this.getDb();
    const tx = db.transaction(["sessions", "diagnostics"], "readonly");
    const session = (await req(
      tx.objectStore("sessions").get(input.sessionId),
    )) as SessionRecord | undefined;
    if (!session || session.ownerToken !== input.ownerToken) {
      throw new Error("unauthorized-session-access");
    }
    const rows = (await req(
      tx.objectStore("diagnostics").index("bySession").getAll(input.sessionId),
    )) as DiagnosticRecord[];
    await txDone(tx);
    return rows;
  }

  async cleanupSession(input: {
    sessionId: string;
    ownerToken: string;
    trackedObjectUrls?: string[];
  }): Promise<{ deleted: boolean; revokedUrls: number }> {
    let revokedUrls = 0;
    for (const url of input.trackedObjectUrls ?? []) {
      URL.revokeObjectURL(url);
      revokedUrls++;
    }
    const db = this.getDb();
    const tx = db.transaction(
      ["sessions", "chunks", "assets", "diagnostics"],
      "readwrite",
    );
    const sessions = tx.objectStore("sessions");
    const session = (await req(sessions.get(input.sessionId))) as
      SessionRecord | undefined;
    if (!session) {
      await txDone(tx);
      return { deleted: false, revokedUrls };
    }
    if (session.ownerToken !== input.ownerToken) {
      tx.abort();
      throw new Error("unauthorized-session-access");
    }
    for (const storeName of ["chunks", "assets", "diagnostics"] as const) {
      const store = tx.objectStore(storeName);
      const keys = await req(
        store.index("bySession").getAllKeys(input.sessionId),
      );
      for (const key of keys) store.delete(key);
    }
    sessions.delete(input.sessionId);
    await txDone(tx);
    if (this.locks.get(session.tabId) === input.sessionId) {
      this.locks.delete(session.tabId);
    }
    return { deleted: true, revokedUrls };
  }

  async sweepExpired(input: {
    now: number;
    maxInactivityMs?: number;
  }): Promise<{ swept: string[]; remaining: string[] }> {
    const limit = input.maxInactivityMs ?? DEFAULT_EXPIRY_MS;
    const db = this.getDb();
    const tx = db.transaction(
      ["sessions", "chunks", "assets", "diagnostics"],
      "readwrite",
    );
    const sessionsStore = tx.objectStore("sessions");
    const all = (await req(sessionsStore.getAll())) as SessionRecord[];
    const swept: string[] = [];
    const remaining: string[] = [];
    for (const session of all) {
      if (input.now - session.updatedAt > limit) {
        for (const storeName of ["chunks", "assets", "diagnostics"] as const) {
          const store = tx.objectStore(storeName);
          const keys = await req(
            store.index("bySession").getAllKeys(session.sessionId),
          );
          for (const key of keys) store.delete(key);
        }
        sessionsStore.delete(session.sessionId);
        if (this.locks.get(session.tabId) === session.sessionId) {
          this.locks.delete(session.tabId);
        }
        swept.push(session.sessionId);
      } else {
        remaining.push(session.sessionId);
      }
    }
    await txDone(tx);
    return { swept, remaining };
  }

  async counts(): Promise<{
    sessions: number;
    chunks: number;
    assets: number;
    diagnostics: number;
  }> {
    const db = this.getDb();
    const tx = db.transaction(
      ["sessions", "chunks", "assets", "diagnostics"],
      "readonly",
    );
    const [sessions, chunks, assets, diagnostics] = await Promise.all([
      req(tx.objectStore("sessions").count()),
      req(tx.objectStore("chunks").count()),
      req(tx.objectStore("assets").count()),
      req(tx.objectStore("diagnostics").count()),
    ]);
    await txDone(tx);
    return { sessions, chunks, assets, diagnostics };
  }
}
