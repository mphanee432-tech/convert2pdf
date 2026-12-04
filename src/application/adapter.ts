import type {
  AssetReference,
  Diagnostic,
  DocumentChunk,
  DocumentHeader,
} from "../document";
import type { RestorationReport } from "./job-state";

export type CaptureScope = DocumentHeader["source"]["scope"];

export type CaptureAdapter = {
  supports(source: Document): boolean;
  capture(input: {
    source: Document;
    scope: CaptureScope;
    signal: AbortSignal;
    persistChunk(chunk: DocumentChunk): Promise<void>;
    persistAsset(ref: AssetReference, blob: Blob): Promise<void>;
  }): Promise<{
    coverage: DocumentHeader["coverage"];
    stopReason: DocumentHeader["stopReason"];
    diagnostics: Diagnostic[];
    restoration: RestorationReport;
  }>;
};
