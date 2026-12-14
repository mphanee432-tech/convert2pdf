import { parseDocumentSnapshot } from "./schema";
import type { ValidationBudget } from "./schema";
import type { Block, DocumentReader, DocumentSnapshot } from "./types";

function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(Object.getOwnPropertyDescriptor(value, key)?.value);
    }
  }
  return value;
}

export function createDocumentReader(
  rawSnapshot: unknown,
  assetBlobs: ReadonlyMap<string, Blob> = new Map(),
  budget?: ValidationBudget,
): DocumentReader {
  const validated: DocumentSnapshot = parseDocumentSnapshot(
    rawSnapshot,
    budget,
  );
  const frozen = deepFreeze(structuredClone(validated));
  const blobs = new Map<string, Blob>();

  for (const ref of frozen.assets) {
    const blob = assetBlobs.get(ref.id);
    if (blob) {
      if (blob.size !== ref.bytes) {
        throw new Error(
          `Asset byte length mismatch for ${ref.id}: expected ${ref.bytes}, got ${blob.size}.`,
        );
      }
      if (blob.type && blob.type !== ref.mime) {
        throw new Error(
          `Asset MIME mismatch for ${ref.id}: expected ${ref.mime}, got ${blob.type}.`,
        );
      }
      blobs.set(ref.id, blob);
    }
  }

  return {
    header: frozen.header,
    assets: frozen.assets,
    diagnostics: frozen.diagnostics,
    styles: frozen.styles ?? Object.freeze([]),
    async *blocks(): AsyncIterable<Readonly<Block>> {
      for (const block of frozen.blocks) {
        yield block;
      }
    },
    async getAsset(id: string): Promise<Blob | undefined> {
      return blobs.get(id);
    },
  };
}
