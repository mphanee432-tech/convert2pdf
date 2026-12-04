export const UDM_SCHEMA_VERSION = "1.0.0-draft.1" as const;

export type Direction = "ltr" | "rtl" | "auto";
export type Mark = "bold" | "italic" | "underline" | "strike" | "sup" | "sub";

export type Provenance = {
  sourceId?: string;
  sourceOrder: number;
  generated?: boolean;
};

export type MathContent = {
  sourceKind: "latex" | "mathml" | "visual" | "unavailable";
  displayMode: boolean;
  originalLatex?: string;
  originalMathml?: string;
  derivedMathml?: string;
  fallbackAssetId?: string;
  diagnostic?: string;
};

export type StyleDefinition = {
  id: string;
  textAlign?: "start" | "center" | "end" | "justify";
  fontWeight?: "normal" | "bold";
  fontStyle?: "normal" | "italic";
  color?: string;
  backgroundColor?: string;
};

export type Inline =
  | {
      type: "text";
      value: string;
      marks?: Mark[];
      lang?: string;
      dir?: Direction;
    }
  | { type: "link"; href: string; marks?: Mark[]; children: Inline[] }
  | { type: "citation"; label: string; href?: string }
  | { type: "inline-code"; value: string; marks?: Mark[] }
  | { type: "inline-math"; math: MathContent; marks?: Mark[] }
  | { type: "inline-image"; assetId: string; alt?: string }
  | { type: "break" };

export type BlockBase = {
  id: string;
  provenance: Provenance;
  styleId?: string;
  lang?: string;
  dir?: Direction;
};

export type TableCell = {
  header?: boolean;
  rowSpan?: number;
  colSpan?: number;
  children: Block[];
};

export type Block = BlockBase &
  (
    | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
    | { type: "paragraph"; children: Inline[] }
    | { type: "list"; ordered: boolean; start: number; items: Block[][] }
    | { type: "blockquote"; children: Block[] }
    | { type: "code"; value: string; language?: string }
    | { type: "equation"; math: MathContent }
    | { type: "table"; rows: TableCell[][]; caption?: Inline[] }
    | { type: "image"; assetId: string; alt?: string; caption?: Inline[] }
    | { type: "figure"; children: Block[]; caption?: Inline[] }
    | {
        type: "conversation-message";
        role: "user" | "assistant" | "other";
        sourceTimestamp?: string;
        children: Block[];
      }
    | {
        type: "widget";
        children: Block[];
        snapshotAssetId?: string;
        dataAssetId?: string;
      }
    | { type: "horizontal-rule" }
    | {
        type: "unsupported";
        reason: string;
        diagnostic?: string;
        inertText?: string | null;
        fallbackAssetId?: string;
      }
  );

export type AssetKind =
  | "raster"
  | "svg"
  | "canvas-snapshot"
  | "math-fallback"
  | "widget-snapshot"
  | "widget-data";

export type AssetReference = {
  id: string;
  kind: AssetKind;
  mime: string;
  bytes: number;
  sha256?: string;
  width?: number;
  height?: number;
  alt?: string;
  safeSourceUrl?: string;
  provenanceNote?: string;
};

export type Diagnostic = {
  code: string;
  severity: "info" | "warning" | "error";
  blockId?: string;
  message: string;
};

export type CaptureScope = "entire" | "main" | "selection" | "messages";
export type CoverageStatus = "known-complete" | "incomplete" | "unknown";

export type DocumentHeader = {
  schemaVersion: typeof UDM_SCHEMA_VERSION;
  id: string;
  metadata: {
    title: string;
    lang?: string;
    dir?: Direction;
    capturedAt: string;
  };
  source: {
    adapterId: string;
    safeUrl?: string;
    scope: CaptureScope;
  };
  coverage: CoverageStatus;
  stopReason: string;
};

export type DocumentChunk = {
  chunkIndex: number;
  blocks: Block[];
};

export type DocumentSnapshot = {
  header: DocumentHeader;
  blocks: Block[];
  assets: AssetReference[];
  diagnostics: Diagnostic[];
  styles?: StyleDefinition[];
};

export interface DocumentReader {
  readonly header: Readonly<DocumentHeader>;
  readonly assets: ReadonlyArray<Readonly<AssetReference>>;
  readonly diagnostics: ReadonlyArray<Readonly<Diagnostic>>;
  readonly styles: ReadonlyArray<Readonly<StyleDefinition>>;
  blocks(): AsyncIterable<Readonly<Block>>;
  getAsset(id: string): Promise<Blob | undefined>;
}
