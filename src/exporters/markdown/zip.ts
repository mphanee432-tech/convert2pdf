import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from "fflate";
import { buildSafeMarkdownFilename } from "../../adapters/chatgpt/selection";
import type { DocumentReader } from "../../document";
import type { MarkdownExportResult } from "./serialize";

// 25 MiB asset budget + 5 MiB headroom for Markdown text and ZIP central directory.
const MAX_ZIP_INPUT_BYTES = 30 * 1024 * 1024;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/iu;

export function buildSafeZipFilename(title?: string): string {
  const md = buildSafeMarkdownFilename(title ?? "");
  return md.endsWith(".md") ? `${md.slice(0, -3)}.zip` : `${md}.zip`;
}

export function isSafeZipEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.length > 240) return false;
  if (entryPath.startsWith("/") || entryPath.includes("\\")) return false;
  if (/[\x00-\x1f\x7f]/u.test(entryPath)) return false;
  const parts = entryPath.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === "..") return false;
    if (WINDOWS_RESERVED.test(part)) return false;
  }
  return true;
}

function shouldDeflateMime(mime: string): boolean {
  return mime === "text/markdown" || mime === "image/svg+xml";
}

export type PackagedMarkdownZip = {
  blob: Blob;
  filename: string;
  entryPaths: string[];
  totalBytes: number;
};

export async function packageMarkdownZip(
  reader: DocumentReader,
  exported: MarkdownExportResult,
  options?: {
    title?: string;
    signal?: AbortSignal;
  },
): Promise<PackagedMarkdownZip> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new DOMException("ZIP packaging aborted.", "AbortError");
  }

  const mdName = buildSafeMarkdownFilename(
    options?.title ?? reader.header.metadata.title,
  );
  const zipName = buildSafeZipFilename(
    options?.title ?? reader.header.metadata.title,
  );
  if (!isSafeZipEntryPath(mdName)) {
    throw new Error(`Unsafe Markdown entry path: ${mdName}`);
  }

  const chunks: Uint8Array[] = [];
  let zipError: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) {
      zipError = err;
      return;
    }
    if (chunk.length > 0) {
      chunks.push(chunk);
    }
  });

  const seenPaths = new Set<string>([mdName.toLowerCase()]);
  const entryPaths: string[] = [mdName];
  let totalInputBytes = 0;

  const mdBytes = strToU8(exported.markdown);
  totalInputBytes += mdBytes.byteLength;
  if (totalInputBytes > MAX_ZIP_INPUT_BYTES) {
    throw new Error("ZIP export exceeded bounded size limit.");
  }

  const mdStream = new ZipDeflate(mdName, { level: 6 });
  zip.add(mdStream);
  mdStream.push(mdBytes, true);
  if (zipError) throw zipError;

  for (const asset of exported.assets) {
    if (signal?.aborted) {
      throw new DOMException("ZIP packaging aborted.", "AbortError");
    }
    if (!isSafeZipEntryPath(asset.relativePath)) {
      throw new Error(`Unsafe asset entry path: ${asset.relativePath}`);
    }
    const lower = asset.relativePath.toLowerCase();
    if (seenPaths.has(lower)) {
      throw new Error(`Duplicate ZIP entry path: ${asset.relativePath}`);
    }
    seenPaths.add(lower);

    const blob = await reader.getAsset(asset.assetId);
    if (!blob) {
      throw new Error(`Missing local asset binary: ${asset.assetId}`);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    totalInputBytes += bytes.byteLength;
    if (totalInputBytes > MAX_ZIP_INPUT_BYTES) {
      throw new Error("ZIP export exceeded bounded size limit.");
    }

    const entry = shouldDeflateMime(asset.mime)
      ? new ZipDeflate(asset.relativePath, { level: 6 })
      : new ZipPassThrough(asset.relativePath);
    zip.add(entry);
    entry.push(bytes, true);
    if (zipError) throw zipError;
    entryPaths.push(asset.relativePath);
  }

  zip.end();
  if (zipError) throw zipError;

  const archiveBlob = new Blob(chunks as BlobPart[], {
    type: "application/zip",
  });
  return {
    blob: archiveBlob,
    filename: zipName,
    entryPaths,
    totalBytes: archiveBlob.size,
  };
}
