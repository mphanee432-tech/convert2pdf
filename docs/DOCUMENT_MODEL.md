# Universal document model (UDM) — draft contract

Status: design proposal, not a frozen production schema. Validate with math, tables, multilingual and PDF/DOCX POCs before finalizing.

## Core contracts (illustrative TypeScript)
```ts
type Direction = 'ltr' | 'rtl' | 'auto';
type Mark = 'bold' | 'italic' | 'underline' | 'strike' | 'sup' | 'sub';
type Provenance = { sourceId?: string; sourceOrder: number; generated?: boolean };
type MathContent = { latex?: string; mathml?: string; fallbackAssetId?: string; sourceKind: 'latex' | 'mathml' | 'visual'; };
type Inline =
  | { type: 'text'; value: string; marks?: Mark[]; lang?: string; dir?: Direction }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'citation'; label: string; href?: string }
  | { type: 'inline-code'; value: string }
  | { type: 'inline-math'; math: MathContent }
  | { type: 'inline-image'; assetId: string; alt?: string }
  | { type: 'break' };
type Base = { id: string; provenance: Provenance; styleId?: string; lang?: string; dir?: Direction };
type Cell = { rowSpan: number; colSpan: number; header?: boolean; children: Block[] };
type Block = Base & (
  | { type: 'heading'; level: 1|2|3|4|5|6; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start?: number; items: Block[][] }
  | { type: 'blockquote'; children: Block[] }
  | { type: 'code'; value: string; language?: string }
  | { type: 'equation'; math: MathContent }
  | { type: 'table'; rows: Cell[][]; caption?: Inline[] }
  | { type: 'image'; assetId: string; alt?: string; caption?: Inline[] }
  | { type: 'figure'; children: Block[]; caption?: Inline[] }
  | { type: 'conversation-message'; role: 'user'|'assistant'|'other'; timestamp?: string; children: Block[] }
  | { type: 'widget'; children: Block[]; snapshotAssetId?: string; dataAssetId?: string }
  | { type: 'horizontal-rule' }
  | { type: 'unsupported'; reason: string; fallbackAssetId?: string }
);
interface AssetReference { id: string; mime: string; bytes: number; checksum?: string; safeSourceUrl?: string; }
interface Diagnostic { code: string; severity: 'info'|'warning'|'error'; blockId?: string; message: string; }
interface DocumentHeader {
  schemaVersion: string; id: string;
  metadata: { title: string; lang?: string; dir?: Direction; capturedAt: string };
  source: { adapterId: string; safeUrl?: string; scope: 'entire'|'main'|'selection'|'messages' };
  coverage: 'known-complete'|'incomplete'|'unknown'; stopReason: string;
}
interface DocumentReader {
  header: DocumentHeader;
  blocks(): AsyncIterable<Block>;
  getAsset(id: string): Promise<Blob | undefined>;
}
```

## Invariants
Use discriminated runtime schemas (e.g. Zod); validate recursive nodes, IDs, references, size/depth, table spans and ordered chunks. Include typed allowlisted style definitions (not executable CSS), structured widget data only when safely accessible, and diagnostics separate from original content. Math stores both original LaTeX and MathML when available; renderer-generated alternatives marked derived. Do not normalize Unicode code points, remove bidi controls, trim code, invent alt text or synthesize missing timestamps. Sanitize URLs and record material security-driven substitutions. Keep binary assets separate, not repeated Base64 in each block. Distinguish capturedAt from source timestamp. Unique stable IDs within document; generated headers/TOC distinct provenance. Preserve nested structures and mixed inline runs. Schema version/migrations explicit; unknown versions fail clearly.

## Manual JSON export
Define documented versioned JSON interchange containing metadata, blocks, safe asset references, styles, diagnostics and coverage. For binary assets, offer safe references and explicitly describe which assets are external/not bundled; JSON alone is not promised as a self-contained archive or importable format. No source HTML or executable JS. Large document JSON generation must respect memory limits. Import/reconversion from saved JSON outside active session not a V1 feature.

## Validation fixtures
Paragraph containing text+inline equation+link; identical repeated messages with distinct IDs; nested table/merged cells; mixed RTL/LTR; emoji ZWJ and combining marks; complex matrix/align; unsupported equation and widget with data+snapshot. Compare semantic equivalence, not only string snapshots. Freeze schema only after POCs cover all three exporters.
