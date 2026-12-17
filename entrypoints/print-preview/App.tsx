import { useCallback, useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";
import {
  createInFlightGuard,
  createRenderGenerationGuard,
} from "../../src/application/preview-lifecycle";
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
import {
  evaluateStrictModePolicy,
  summarizeWarnings,
  type CaptureScope,
  type CoverageStatus,
  type Diagnostic,
  type DocumentStatistics,
  type StructuredWarning,
  type WarningSummary,
} from "../../src/document";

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
  strict?: boolean;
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
      ...(params.get("strict") === "1" ? { strict: true } : {}),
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
  timeoutMs?: number,
): Promise<{ failedCount: number }> {
  const imgs = [...host.querySelectorAll("img")];
  if (imgs.length === 0) return { failedCount: 0 };
  // Scale bounded readiness timeout with image count (4 s base + 25 ms/image,
  // capped at 30 s) so 500-1,000 local blob: images decode before printing (ADR 087).
  const effectiveTimeoutMs =
    timeoutMs ?? Math.min(30_000, Math.max(4_000, 4_000 + imgs.length * 25));
  const waitOne = async (img: HTMLImageElement) => {
    if (!img.complete) {
      await new Promise<void>((resolve) => {
        const done = () => {
          img.removeEventListener("load", done);
          img.removeEventListener("error", done);
          resolve();
        };
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      });
    }
    if (
      img.complete &&
      img.naturalWidth > 0 &&
      typeof img.decode === "function"
    ) {
      try {
        await img.decode();
      } catch {
        // Ignore decode rejection here; naturalWidth/complete check below reports failures.
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(imgs.map(waitOne)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, effectiveTimeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
  const [strictMode, setStrictMode] = useState<boolean>(() =>
    Boolean(parseQuery()?.strict),
  );
  const [filename, setFilename] = useState<string>("");
  const filenameEditedRef = useRef(false);
  const defaultTitleRef = useRef("chatgpt-export");
  const [status, setStatus] = useState("Loading local capture session…");
  const [error, setError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<CoverageStatus | null>(null);
  const [docScope, setDocScope] = useState<CaptureScope>("entire");
  const [docStopReason, setDocStopReason] = useState<string>("unproven-edge");
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [warningSummary, setWarningSummary] = useState<WarningSummary | null>(
    null,
  );
  const [statistics, setStatistics] = useState<DocumentStatistics | null>(null);
  const [ready, setReady] = useState(false);
  const [printing, setPrinting] = useState(false);

  const previewHostRef = useRef<HTMLDivElement | null>(null);
  const styleElRef = useRef<HTMLStyleElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const renderGuardRef = useRef(createRenderGenerationGuard());
  const printGuardRef = useRef(createInFlightGuard());
  const revalidatingRef = useRef(false);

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
    setStatistics(null);
    setWarningSummary(null);
    setDiagnostics([]);
    setReady(false);
  }, [revokeAllObjectUrls]);

  const invalidateSessionPreview = useCallback(
    (result: Extract<SessionVerificationResult, { ok: false }>) => {
      renderGuardRef.current.invalidate();
      clearRenderedPreview();
      setError(formatVerificationError(result));
      setStatus("Capture session unavailable.");
    },
    [clearRenderedPreview],
  );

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
    const { id: genId, signal } = renderGuardRef.current.next();
    const isStale = () => !renderGuardRef.current.isCurrent(genId);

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
      if (isStale()) return;
      if (!swStatus.ok) {
        invalidateSessionPreview(swStatus);
        return;
      }

      const store = new NativeDocumentStore();
      await store.open();
      if (isStale()) {
        store.close();
        return;
      }
      const createdUrls: string[] = [];
      let urlsCommitted = false;
      try {
        const reader = await openPersistentDocumentReader(store, {
          sessionId: query.sessionId,
          ownerId: browser.runtime.id,
          documentId: query.documentId,
        });
        if (isStale()) return;

        // Resolve local binary assets into trusted extension-owned blob: URLs.
        // For SVGs, create an export-only theme-adapted Blob copy without mutating stored assets.
        const assetUrlMap = new Map<string, string>();
        for (const ref of reader.assets) {
          if (isStale()) return;
          const blob = await reader.getAsset(ref.id);
          if (isStale()) return;
          if (blob && blob.size === ref.bytes) {
            let renderBlob = blob;
            if (ref.kind === "svg" && ref.mime === "image/svg+xml") {
              const svgSource = await blob.text();
              if (isStale()) return;
              const adapted = adaptSvgForPdfTheme(svgSource, theme);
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
        if (isStale()) return;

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
          signal,
          resolveAssetSrc: (assetId) => assetUrlMap.get(assetId),
        });
        if (isStale()) return;

        // Swap object URLs cleanly so previously created blobs are always revoked.
        revokeAllObjectUrls();
        for (const url of createdUrls) objectUrlsRef.current.add(url);
        urlsCommitted = true;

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
          if (isStale()) return;
          decodeFailedCount = imgReadiness.failedCount;
          const rendered = previewHostRef.current.firstElementChild;
          if (
            rendered instanceof HTMLElement &&
            rendered.querySelector("table.pdf-table")
          ) {
            await document.fonts.ready;
            if (isStale()) return;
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
        if (isStale()) return;

        const combinedDiagnostics: Diagnostic[] = [
          ...reconstructed.diagnostics,
          ...(decodeFailedCount > 0
            ? [
                {
                  code: "pdf-image-decode-failed",
                  severity: "warning" as const,
                  message:
                    "One or more local images failed to decode in print preview.",
                },
              ]
            : []),
        ];
        const summary = summarizeWarnings(
          combinedDiagnostics,
          reconstructed.coverage,
          reader.header.stopReason,
        );
        const stats: DocumentStatistics = {
          ...reconstructed.statistics,
          warningsCount: summary.totalCount,
          omissionsCount: summary.omissions.length,
          fallbacksCount: summary.fallbacks.length,
          informationalCount: summary.informational.length,
        };
        setCoverage(reconstructed.coverage);
        setDocScope(reader.header.source.scope);
        setDocStopReason(reader.header.stopReason);
        setDiagnostics(combinedDiagnostics);
        setWarningSummary(summary);
        setStatistics(stats);
        setReady(true);

        if (reconstructed.coverage === "incomplete") {
          setStatus(
            "Partial capture preview ready (incomplete). Review warnings before saving via Chrome Print.",
          );
        } else if (summary.totalCount > 0) {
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
        if (!isStale()) {
          clearRenderedPreview();
          setError(
            "Could not load the finalized capture from local extension storage.",
          );
          setStatus("Print preview failed.");
        }
      } finally {
        if (!urlsCommitted) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
        }
        store.close();
      }
    }

    void loadPreview();
    return () => {
      if (renderGuardRef.current.isCurrent(genId)) {
        renderGuardRef.current.invalidate();
      }
    };
  }, [
    paperSize,
    orientation,
    marginMm,
    theme,
    fontFamily,
    fontSizePt,
    clearRenderedPreview,
    invalidateSessionPreview,
    revokeAllObjectUrls,
    verifyFinalizedSession,
  ]);

  useEffect(() => {
    async function revalidateOnReturn() {
      if (revalidatingRef.current) return;
      const query = parseQuery();
      if (!query) return;
      revalidatingRef.current = true;
      try {
        const stillActive = await verifyFinalizedSession(query);
        if (!stillActive.ok) {
          invalidateSessionPreview(stillActive);
        }
      } finally {
        revalidatingRef.current = false;
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void revalidateOnReturn();
      }
    };
    const onFocus = () => {
      void revalidateOnReturn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [invalidateSessionPreview, verifyFinalizedSession]);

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

  const strictDecision = evaluateStrictModePolicy({
    strictMode,
    sessionValid: ready && !error,
    ...(error ? { sessionError: error } : {}),
    coverage: coverage ?? "unknown",
    scope: docScope,
    stopReason: docStopReason,
    diagnostics,
  });

  async function handlePrint() {
    if (!printGuardRef.current.tryEnter()) return;
    setPrinting(true);
    try {
      const query = parseQuery();
      if (!query) return;
      const stillActive = await verifyFinalizedSession(query);
      if (!stillActive.ok) {
        invalidateSessionPreview(stillActive);
        return;
      }
      const printDecision = evaluateStrictModePolicy({
        strictMode,
        sessionValid: true,
        coverage: coverage ?? stillActive.status.coverage,
        scope: docScope,
        stopReason: stillActive.status.stopReason ?? docStopReason,
        diagnostics,
      });
      if (!printDecision.allowed) {
        setStatus(
          `Export blocked by strict mode: ${printDecision.blockingReasons.join(" ")}`,
        );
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
    } finally {
      printGuardRef.current.exit();
      setPrinting(false);
    }
  }

  function renderWarningItems(items: readonly StructuredWarning[]) {
    return items.map((w) => (
      <li key={`${w.code}:${w.blockId ?? ""}:${w.message}`}>
        {w.message} <code>[{w.code}]</code>
        {w.blockId ? ` (block: ${w.blockId})` : ""}
      </li>
    ));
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
        <label>
          <input
            type="checkbox"
            aria-label="Strict mode"
            checked={strictMode}
            onChange={(e) => setStrictMode(e.target.checked)}
            disabled={!ready}
          />
          Strict mode
        </label>
        <button
          type="button"
          onClick={() => void handlePrint()}
          disabled={!ready || printing || !strictDecision.allowed}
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

      {!error && statistics && (
        <section
          className="preview-stats pdf-no-print"
          aria-label="Conversion statistics"
        >
          <span>
            <strong>Messages:</strong> {statistics.totalMessages}
            {statistics.totalMessages > 0
              ? ` (${statistics.messagesByRole.user} user, ${statistics.messagesByRole.assistant} assistant${statistics.messagesByRole.other > 0 ? `, ${statistics.messagesByRole.other} other` : ""})`
              : ""}
            {!statistics.sourceTotalKnown ? " · source total unknown" : ""}
          </span>
          <span>
            <strong>Code blocks:</strong> {statistics.codeBlocks}
          </span>
          <span>
            <strong>Math:</strong> {statistics.mathExpressions}
          </span>
          <span>
            <strong>Tables:</strong> {statistics.tables}
          </span>
          <span>
            <strong>Visual assets:</strong> {statistics.uniqueVisualAssets}
            {statistics.visualAssetReferences !== statistics.uniqueVisualAssets
              ? ` (${statistics.visualAssetReferences} refs)`
              : ""}
          </span>
          <span>
            <strong>Warnings:</strong> {statistics.warningsCount} (
            {statistics.omissionsCount} omissions)
          </span>
        </section>
      )}

      {!error && strictMode && !strictDecision.allowed && (
        <section className="preview-strict-block pdf-no-print" role="alert">
          <strong>Export blocked by strict mode</strong>
          <ul>
            {strictDecision.blockingReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
      )}

      {!error &&
        warningSummary &&
        (warningSummary.totalCount > 0 || coverage !== "known-complete") && (
          <aside className="preview-banner pdf-no-print">
            {coverage && (
              <p>
                <strong>Coverage:</strong> {coverage}
                {warningSummary.coverageNotice
                  ? ` — ${warningSummary.coverageNotice}`
                  : ""}
              </p>
            )}
            {warningSummary.omissions.length > 0 && (
              <div>
                <strong>
                  Detected omissions / fidelity violations (
                  {warningSummary.omissions.length})
                </strong>
                <ul aria-label="PDF export omissions">
                  {renderWarningItems(warningSummary.omissions)}
                </ul>
              </div>
            )}
            {warningSummary.fallbacks.length > 0 && (
              <div>
                <strong>
                  Meaning-preserving fallbacks (
                  {warningSummary.fallbacks.length})
                </strong>
                <ul aria-label="PDF export fallbacks">
                  {renderWarningItems(warningSummary.fallbacks)}
                </ul>
              </div>
            )}
            {warningSummary.informational.length > 0 && (
              <div>
                <strong>
                  Informational notices ({warningSummary.informational.length})
                </strong>
                <ul aria-label="PDF export notices">
                  {renderWarningItems(warningSummary.informational)}
                </ul>
              </div>
            )}
          </aside>
        )}

      <div className="preview-sheet" ref={previewHostRef} />
    </div>
  );
}
