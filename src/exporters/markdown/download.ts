import { buildSafeMarkdownFilename } from "../../adapters/chatgpt/selection";

export type LocalDownloadResult =
  | { ok: true; filename: string; bytes: number }
  | { ok: false; code: "empty-markdown" | "download-dispatch-failed" };

export function requestLocalMarkdownDownload(
  markdown: string,
  titleOrFilename: string,
): LocalDownloadResult {
  if (!markdown.trim()) {
    return { ok: false, code: "empty-markdown" };
  }
  const filename = titleOrFilename.endsWith(".md")
    ? buildSafeMarkdownFilename(titleOrFilename.slice(0, -3))
    : buildSafeMarkdownFilename(titleOrFilename);

  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  let url: string | undefined;
  try {
    url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    return { ok: true, filename, bytes: blob.size };
  } catch {
    return { ok: false, code: "download-dispatch-failed" };
  } finally {
    if (url) {
      const target = url;
      setTimeout(() => URL.revokeObjectURL(target), 30_000);
    }
  }
}
