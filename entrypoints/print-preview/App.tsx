import { useCallback, useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";
import {
  NativeDocumentStore,
  openPersistentDocumentReader,
} from "../../src/infrastructure/storage";
import {
  adaptSvgForPdfTheme,
  buildSafePdfDocumentTitle,
  normalizePdfPrintOptions,
  pdfContentDimensions,
  PDF_FONT_SIZE_OPTIONS,
  reconstructDocumentToPrintHtml,
  type PdfFontFamily,
  type PdfOrientation,
  type PdfPaperSize,
  type PdfTheme,
} from "../../src/exporters/pdf";
import { markOversizedTableRows } from "../../src/exporters/pdf/table-layout";
import type { CoverageStatus } from "../../src/document";

const ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/u;

type SwStatusResponse =
  | { ok: false; code: string }
  | {
      ok: true;
      status: "finalized";
      sessionId: string;
      jobId: string;
      documentId: string;
      captureState: string;
      coverage: CoverageStatus;
      stopReason?: string;
    }
  | { ok: true; status: "idle" | "active" | "failed" };

type PreviewQuery = {
  sessionId: string;
  documentId: string;
  jobId: string;
};

function isValidQuery(candidate: unknown): candidate is PreviewQuery {
  if (!candidate || typeof candidate !== "object") return false;
  const { sessionId, documentId, jobId } = candidate as Record<string, unknown>;
  return (
    typeof sessionId === "string" &&
    typeof documentId === "string" &&
    typeof jobId === "string" &&
    ID_RE.test(sessionId) &&
    ID_RE.test(documentId) &&
    ID_RE.test(jobId)
  );
}

function parseQuery(): PreviewQuery | null {
  if (window.location.search) {
    const params = new URLSearchParams(window.location.search);
    const parsed: PreviewQuery = {
      sessionId: params.get("sessionId") ?? "",
      documentId: params.get("documentId") ?? "",
      jobId: params.get("jobId") ?? "",
    };
    if (!isValidQuery(parsed)) {
      return null;
    }
    // Preserve validated session reference in per-tab history state (survives reload, cleared on tab close)
    // and strip internal query identifiers from the visible URL before printing.
    try {
      window.history.replaceState(
        { previewSession: parsed },
        "",
        window.location.pathname,
      );
    } catch {
      // Ignore if history API is unavailable; query remains usable.
    }
    return parsed;
  }
  const state = window.history.state as { previewSession?: unknown } | null;
  if (state && isValidQuery(state.previewSession)) {
    return state.previewSession;
  }
  return null;
}

type SessionVerificationResult =
  | {
      ok: true;
      status: Extract<SwStatusResponse, { ok: true; status: "finalized" }>;
    }
  | {
      ok: false;
      category:
        "session-unavailable" | "authorization-failed" | "runtime-error";
      code: string;
    };

async function waitForPreviewImages(
  host: HTMLElement,
  timeoutMs = 4_000,
): Promise<{ failedCount: number }> {
  const imgs = [...host.querySelectorAll("img")];
  if (imgs.length === 0) return { failedCount: 0 };
  const waitOne = (img: HTMLImageElement) =>
    img.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const done = () => {
            img.removeEventListener("load", done);
            img.removeEventListener("error", done);
            resolve();
          };
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        });
  await Promise.race([
    Promise.all(imgs.map(waitOne)),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  let failedCount = 0;
  for (const img of imgs) {
    if (!img.complete || img.naturalWidth === 0) {
      failedCount++;
    }
  }
  return { failedCount };
}

function formatVerificationError(
  result: Extract<SessionVerificationResult, { ok: false }>,
): string {
  if (result.category === "authorization-failed") {
    return `Print preview authorization failed (${result.code}). Reload the extension and reopen Print Preview from the popup.`;
  }
  if (result.category === "runtime-error") {
    return `Print preview could not reach the extension background worker (${result.code}). Reopen Print Preview from the popup.`;
  }
  return "This capture session is no longer active, has expired, or was cleared.";
}

export default function App() {
  const [paperSize, setPaperSize] = useState<PdfPaperSize>("A4");
  const [orientation, setOrientation] = useState<PdfOrientation>("portrait");
  const [marginMm, setMarginMm] = useState<number>(15);
  const [theme, setTheme] = useState<PdfTheme>("light");
  const [fontFamily, setFontFamily] = useState<PdfFontFamily>("system");
  const [fontSizePt, setFontSizePt] = useState<number>(10.5);
  const [filename, setFilename] = useState<string>("");
  const filenameEditedRef = useRef(false);
  const defaultTitleRef = useRef("chatgpt-export");
  const [status, setStatus] = useState("Loading local capture session…");
  const [error, setError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<CoverageStatus | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  const previewHostRef = useRef<HTMLDivElement | null>(null);
  const styleElRef = useRef<HTMLStyleElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const revokeAllObjectUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
  }, []);

  const clearRenderedPreview = useCallback(() => {
    revokeAllObjectUrls();
    if (previewHostRef.current) {
      previewHostRef.current.replaceChildren();
    }
    if (styleElRef.current) {
      styleElRef.current.textContent = "";
    }
    setReady(false);
  }, [revokeAllObjectUrls]);

  const verifyFinalizedSession = useCallback(
    async (query: {
      sessionId: string;
      documentId: string;
      jobId: string;
    }): Promise<SessionVerificationResult> => {
      let res: SwStatusResponse | undefined;
      try {
        res = (await browser.runtime.sendMessage({
          type: "capture:status",
          sessionId: query.sessionId,
        })) as SwStatusResponse | undefined;
      } catch {
        // One bounded retry in case the MV3 service worker was waking up.
        await new Promise((r) => setTimeout(r, 150));
        try {
          res = (await browser.runtime.sendMessage({
            type: "capture:status",
            sessionId: query.sessionId,
          })) as SwStatusResponse | undefined;
        } catch {
          return {
            ok: false,
            category: "runtime-error",
            code: "sw-unreachable",
          };
        }
      }
      if (!res) {
        return { ok: false, category: "runtime-error", code: "empty-response" };
      }
      if (!res.ok) {
        const isAuth =
          res.code === "unauthorized-sender" ||
          res.code === "unauthorized-sender-role";
        return {
          ok: false,
          category: isAuth ? "authorization-failed" : "runtime-error",
          code: res.code,
        };
      }
      if (
        res.status !== "finalized" ||
        res.sessionId !== query.sessionId ||
        res.documentId !== query.documentId ||
        res.jobId !== query.jobId
      ) {
        return {
          ok: false,
          category: "session-unavailable",
          code: res.status !== "finalized" ? res.status : "id-mismatch",
        };
      }
      return { ok: true, status: res };
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadPreview() {
      const query = parseQuery();
      if (!query) {
        clearRenderedPreview();
        setError(
          "Invalid or missing capture session parameters. Open print preview from the extension popup.",
        );
        setStatus("Print preview unavailable.");
        return;
      }

      setError(null);
      setStatus("Verifying active capture session…");

      const swStatus = await verifyFinalizedSession(query);
      if (cancelled) return;
      if (!swStatus.ok) {
        clearRenderedPreview();
        setError(formatVerificationError(swStatus));
        setStatus("Capture session unavailable.");
        return;
      }

      const store = new NativeDocumentStore();
      await store.open();
      try {
        const reader = await openPersistentDocumentReader(store, {
          sessionId: query.sessionId,
          ownerId: browser.runtime.id,
          documentId: query.documentId,
        });
        if (cancelled) return;

        // Resolve local binary assets into trusted extension-owned blob: URLs.
        // For SVGs, create an export-only theme-adapted Blob copy without mutating stored assets.
        const assetUrlMap = new Map<string, string>();
        const createdUrls: string[] = [];
        for (const ref of reader.assets) {
          const blob = await reader.getAsset(ref.id);
          if (blob && blob.size === ref.bytes) {
            let renderBlob = blob;
            if (ref.kind === "svg" && ref.mime === "image/svg+xml") {
              const adapted = adaptSvgForPdfTheme(await blob.text(), theme);
              if (adapted.transformed) {
                renderBlob = new Blob([adapted.svgText], {
                  type: "image/svg+xml",
                });
              }
            }
            const url = URL.createObjectURL(renderBlob);
            createdUrls.push(url);
            assetUrlMap.set(ref.id, url);
          }
        }
        if (cancelled) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
          return;
        }

        const autoFilename = buildSafePdfDocumentTitle(
          reader.header.metadata.title,
        );
        defaultTitleRef.current = autoFilename;
        if (!filenameEditedRef.current) {
          setFilename(autoFilename);
        }

        const reconstructed = await reconstructDocumentToPrintHtml(reader, {
          paperSize,
          orientation,
          marginMm,
          theme,
          fontFamily,
          fontSizePt,
          includeMetadataHeader: true,
          resolveAssetSrc: (assetId) => assetUrlMap.get(assetId),
        });
        if (cancelled) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
          return;
        }

        // Swap object URLs cleanly so previously created blobs are always revoked.
        revokeAllObjectUrls();
        for (const url of createdUrls) objectUrlsRef.current.add(url);

        if (!styleElRef.current) {
          const styleEl = document.createElement("style");
          styleEl.setAttribute("data-pdf-print-style", "true");
          document.head.appendChild(styleEl);
          styleElRef.current = styleEl;
        }
        styleElRef.current.textContent = reconstructed.css;

        let decodeFailedCount = 0;
        if (previewHostRef.current) {
          const parsed = new DOMParser().parseFromString(
            reconstructed.bodyHtml,
            "text/html",
          );
          const rootEl = parsed.body.firstElementChild;
          previewHostRef.current.replaceChildren();
          if (rootEl) {
            previewHostRef.current.appendChild(
              document.importNode(rootEl, true),
            );
          }
          const imgReadiness = await waitForPreviewImages(
            previewHostRef.current,
          );
          if (cancelled) return;
          decodeFailedCount = imgReadiness.failedCount;
          const rendered = previewHostRef.current.firstElementChild;
          if (
            rendered instanceof HTMLElement &&
            rendered.querySelector("table.pdf-table")
          ) {
            await document.fonts.ready;
            if (cancelled) return;
            markOversizedTableRows(
              rendered,
              pdfContentDimensions(
                normalizePdfPrintOptions({
                  paperSize,
                  orientation,
                  marginMm,
                  fontFamily,
                  fontSizePt,
                }),
              ),
            );
          }
        }

        const uniqueWarnings = [
          ...new Set([
            ...reconstructed.diagnostics.map((d) => d.message),
            ...(decodeFailedCount > 0
              ? ["One or more local images failed to decode in print preview."]
              : []),
          ]),
        ];
        setCoverage(reconstructed.coverage);
        setWarnings(uniqueWarnings);
        setReady(true);

        if (reconstructed.coverage === "incomplete") {
          setStatus(
            "Partial capture preview ready (incomplete). Review warnings before saving via Chrome Print.",
          );
        } else if (uniqueWarnings.length > 0) {
          setStatus(
            `Preview ready with warnings (${reconstructed.coverage}). Use Print / Save as PDF to save via Chrome.`,
          );
        } else if (reconstructed.coverage === "unknown") {
          setStatus(
            "Preview ready. Full conversation coverage could not be independently verified. Use Print / Save as PDF to save via Chrome.",
          );
        } else {
          setStatus(
            "Preview ready. Use Print / Save as PDF to save via Chrome.",
          );
        }
      } catch {
        if (!cancelled) {
          clearRenderedPreview();
          setError(
            "Could not load the finalized capture from local extension storage.",
          );
          setStatus("Print preview failed.");
        }
      } finally {
        store.close();
      }
    }

    void loadPreview();
    return () => {
      cancelled = true;
    };
  }, [
    paperSize,
    orientation,
    marginMm,
    theme,
    fontFamily,
    fontSizePt,
    clearRenderedPreview,
    revokeAllObjectUrls,
    verifyFinalizedSession,
  ]);

  useEffect(() => {
    const onUnload = () => revokeAllObjectUrls();
    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      revokeAllObjectUrls();
      styleElRef.current?.remove();
      styleElRef.current = null;
    };
  }, [revokeAllObjectUrls]);

  async function handlePrint() {
    const query = parseQuery();
    if (!query) return;
    const stillActive = await verifyFinalizedSession(query);
    if (!stillActive.ok) {
      clearRenderedPreview();
      setError(formatVerificationError(stillActive));
      setStatus("Capture session unavailable.");
      return;
    }
    const safePrintTitle = buildSafePdfDocumentTitle(
      filename.trim() ? filename : defaultTitleRef.current,
    );
    document.title = safePrintTitle;
    setStatus(
      "Print dialog opened. Complete Save as PDF in Chrome to save the file.",
    );
    window.print();
  }

  return (
    <div className="preview-shell" data-theme={theme}>
      <header className="preview-toolbar pdf-no-print">
        <h1>GPT to PDF · Print Preview</h1>
        <label>
          Theme
          <select
            aria-label="Theme"
            value={theme}
            onChange={(e) => setTheme(e.target.value as PdfTheme)}
            disabled={!ready}
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label>
          Paper
          <select
            aria-label="Paper size"
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as PdfPaperSize)}
            disabled={!ready}
          >
            <option value="A4">A4</option>
            <option value="A3">A3</option>
            <option value="Letter">Letter</option>
          </select>
        </label>
        <label>
          Orientation
          <select
            aria-label="Orientation"
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as PdfOrientation)}
            disabled={!ready}
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </label>
        <label>
          Margins
          <select
            aria-label="Margins"
            value={marginMm}
            onChange={(e) => setMarginMm(Number(e.target.value))}
            disabled={!ready}
          >
            <option value={10}>10 mm</option>
            <option value={15}>15 mm</option>
            <option value={20}>20 mm</option>
          </select>
        </label>
        <label>
          Font
          <select
            aria-label="Font family"
            value={fontFamily}
            onChange={(e) => setFontFamily(e.target.value as PdfFontFamily)}
            disabled={!ready}
          >
            <option value="system">System</option>
            <option value="sans">Sans-serif</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        </label>
        <label>
          Size
          <select
            aria-label="Font size"
            value={fontSizePt}
            onChange={(e) => setFontSizePt(Number(e.target.value))}
            disabled={!ready}
          >
            {PDF_FONT_SIZE_OPTIONS.map((pt) => (
              <option key={pt} value={pt}>
                {pt} pt
              </option>
            ))}
          </select>
        </label>
        <label>
          Filename
          <input
            type="text"
            aria-label="PDF filename"
            value={filename}
            placeholder="chatgpt-export"
            maxLength={120}
            onChange={(e) => {
              filenameEditedRef.current = true;
              setFilename(e.target.value);
            }}
            disabled={!ready}
          />
        </label>
        <button
          type="button"
          onClick={() => void handlePrint()}
          disabled={!ready}
        >
          Print / Save as PDF
        </button>
        <span role="status">{status}</span>
        <span className="preview-print-tip">
          {theme === "dark"
            ? "Tip: For Dark PDFs, enable Background graphics under Print / Save as PDF → More settings → Options (and disable Headers and footers if desired)."
            : "Tip: Under Print / Save as PDF → More settings, enable Background graphics for dark diagrams and disable Headers and footers if desired."}
        </span>
      </header>

      {error && (
        <section className="preview-error pdf-no-print" role="alert">
          <strong>Print preview unavailable</strong>
          <p>{error}</p>
        </section>
      )}

      {!error && (warnings.length > 0 || coverage !== "known-complete") && (
        <aside className="preview-banner pdf-no-print">
          {coverage && (
            <p>
              <strong>Coverage:</strong> {coverage}
              {coverage === "unknown"
                ? " — Full conversation coverage could not be independently verified."
                : ""}
            </p>
          )}
          {warnings.length > 0 && (
            <ul aria-label="PDF export warnings">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </aside>
      )}

      <div className="preview-sheet" ref={previewHostRef} />
    </div>
  );
}
