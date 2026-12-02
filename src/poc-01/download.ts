// A fixed basename keeps page input out of the Windows download path.
export function requestMarkdownDownload(markdown: string): void {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "gpt-to-pdf-poc-01.md";
  try {
    anchor.click();
  } finally {
    // Chrome may resolve the Blob after click dispatch. Popup teardown also releases it.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
