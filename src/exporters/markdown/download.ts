import { buildSafeMarkdownFilename } from "../../adapters/chatgpt/selection";
import { buildSafeZipFilename } from "./zip";

export type LocalDownloadResult = {
  ok: boolean;
  filename: string;
};

function triggerBlobDownload(
  blob: Blob,
  filename: string,
): LocalDownloadResult {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  try {
    document.body.append(link);
    link.click();
    return { ok: true, filename };
  } catch {
    return { ok: false, filename };
  } finally {
    link.remove();
    // Keep object URL briefly so Chrome can initiate the local download cleanly.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function requestLocalMarkdownDownload(
  markdown: string,
  title?: string,
): LocalDownloadResult {
  const filename = buildSafeMarkdownFilename(title ?? "");
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  return triggerBlobDownload(blob, filename);
}

export function requestLocalZipDownload(
  blob: Blob,
  title?: string,
): LocalDownloadResult {
  const filename = buildSafeZipFilename(title);
  return triggerBlobDownload(blob, filename);
}
