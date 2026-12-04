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
      NativeDocumentStore: typeof NativeDocumentStore;
      StorageError: typeof StorageError;
      openPersistentDocumentReader: typeof openPersistentDocumentReader;
      sha256HexFromBlob: typeof sha256HexFromBlob;
    };
  }
}

window.__storageHarness = {
  UDM_SCHEMA_VERSION,
  NativeDocumentStore,
  StorageError,
  openPersistentDocumentReader,
  sha256HexFromBlob,
};
