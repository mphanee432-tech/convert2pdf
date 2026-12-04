import {
  DEFAULT_INACTIVITY_EXPIRY_MS,
  SessionLifecycleManager,
} from "../../../src/application";
import { UDM_SCHEMA_VERSION } from "../../../src/document";
import {
  NativeDocumentStore,
  StorageError,
  openPersistentDocumentReader,
  sha256HexFromBlob,
} from "../../../src/infrastructure/storage";

declare global {
  interface Window {
    __storageHarness: {
      UDM_SCHEMA_VERSION: string;
      DEFAULT_INACTIVITY_EXPIRY_MS: number;
      SessionLifecycleManager: typeof SessionLifecycleManager;
      NativeDocumentStore: typeof NativeDocumentStore;
      StorageError: typeof StorageError;
      openPersistentDocumentReader: typeof openPersistentDocumentReader;
      sha256HexFromBlob: typeof sha256HexFromBlob;
    };
  }
}

window.__storageHarness = {
  UDM_SCHEMA_VERSION,
  DEFAULT_INACTIVITY_EXPIRY_MS,
  SessionLifecycleManager,
  NativeDocumentStore,
  StorageError,
  openPersistentDocumentReader,
  sha256HexFromBlob,
};
