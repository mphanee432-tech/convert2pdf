import { describe, expect, test } from "vitest";
import {
  adaptSvgForPdfTheme,
  computeContrastRatio,
  parseSvgColor,
} from "../../src/exporters/pdf";

describe("M4-01K theme-aware SVG presentation (Option A + Option B)", () => {
  test("SVG-THEME-01/02/04: fixes pale #EDEDED labels inside light pastel and neutral internal boxes in BOTH Light and Dark themes (>= 4.5:1 contrast)", () => {
    // Reproduces Pages 4, 36, 48, 75: pale #EDEDED labels over light pastel & neutral internal boxes
    const paleOnLightBoxes =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 220" width="560" height="220">' +
      '<rect x="0" y="0" width="560" height="220" fill="rgb(24, 35, 51)"/>' +
      '<rect x="20" y="50" width="220" height="90" rx="8" fill="#fef3c7" stroke="#f59e0b"/>' +
      '<text x="130" y="100" fill="#EDEDED" font-size="16" text-anchor="middle">Core Agent</text>' +
      '<rect x="310" y="50" width="220" height="90" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/>' +
      '<text x="420" y="100" fill="#EDEDED" font-size="16" text-anchor="middle"><tspan x="420">Export Lifecycle</tspan></text>' +
      "</svg>";

    // Before: #EDEDED on #FEF3C7 has ~1.09:1 contrast (nearly invisible!)
    expect(
      computeContrastRatio(
        parseSvgColor("#EDEDED")!,
        parseSvgColor("#fef3c7")!,
      ),
    ).toBeLessThan(1.5);

    // Light theme: pastel box #fef3c7 & light neutral box #f1f5f9 stay light, so BOTH #EDEDED labels darken to #0f172a
    const lightOut = adaptSvgForPdfTheme(paleOnLightBoxes, "light");
    expect(lightOut.transformed).toBe(true);
    expect(lightOut.needsLightSurface).toBe(false);
    expect(lightOut.svgText).toContain('fill="#fef3c7"');
    expect(lightOut.svgText).toContain('fill="#0f172a"');
    expect(
      computeContrastRatio(
        parseSvgColor("#0f172a")!,
        parseSvgColor("#fef3c7")!,
      ),
    ).toBeGreaterThanOrEqual(14);

    // Dark theme: chromatic pastel #fef3c7 stays pastel with darkened #0f172a text (>14:1),
    // while neutral #f1f5f9 card adapts to dark slate #1e293b where #EDEDED has >12:1 contrast!
    const darkOut = adaptSvgForPdfTheme(paleOnLightBoxes, "dark");
    expect(darkOut.transformed).toBe(true);
    expect(darkOut.needsLightSurface).toBe(false);
    expect(darkOut.svgText).toContain('fill="#fef3c7"');
    expect(darkOut.svgText).toContain('fill="#1e293b"');
    expect(darkOut.svgText).toContain('fill="#0f172a"');
    expect(darkOut.svgText).toContain('fill="#EDEDED"');
    expect(
      computeContrastRatio(
        parseSvgColor("#EDEDED")!,
        parseSvgColor("#1e293b")!,
      ),
    ).toBeGreaterThanOrEqual(12);
  });

  test("SVG-THEME-01/03/05: adapts dark labels, nested <g> inherited fills, connectors, and arrow markers on dark PDF pages while preserving chromatic chart bars", () => {
    const chartAndArrows =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 180" width="460" height="180">' +
      '<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#1e293b"/></marker></defs>' +
      '<line x1="40" y1="140" x2="420" y2="140" stroke="#1e293b" stroke-width="2" marker-end="url(#arr)"/>' +
      '<rect x="80" y="50" width="70" height="90" fill="#2563eb"/>' +
      '<rect x="200" y="80" width="70" height="60" fill="#10b981"/>' +
      '<g transform="translate(0, 10)" fill="#1e293b">' +
      '<text x="115" y="154" font-size="14" text-anchor="middle">Search</text>' +
      '<text x="235" y="154" font-size="14" text-anchor="middle">Export</text>' +
      "</g></svg>";

    const darkOut = adaptSvgForPdfTheme(chartAndArrows, "dark");
    expect(darkOut.transformed).toBe(true);
    expect(darkOut.needsLightSurface).toBe(false);
    // Chromatic chart bars untouched
    expect(darkOut.svgText).toContain('fill="#2563eb"');
    expect(darkOut.svgText).toContain('fill="#10b981"');
    // Dark labels lifted to #f8fafc (>15:1 on #0f172a) and neutral connector/marker lifted to #cbd5e1 (>11:1)
    expect(darkOut.svgText).toContain('fill="#f8fafc"');
    expect(darkOut.svgText).toContain('stroke="#cbd5e1"');
    expect(darkOut.svgText).toContain('fill="#cbd5e1"');
    expect(
      computeContrastRatio(
        parseSvgColor("#f8fafc")!,
        parseSvgColor("#0f172a")!,
      ),
    ).toBeGreaterThanOrEqual(15);
    expect(
      computeContrastRatio(
        parseSvgColor("#cbd5e1")!,
        parseSvgColor("#0f172a")!,
      ),
    ).toBeGreaterThanOrEqual(10);
  });

  test("SVG-THEME-01: adapts small monochrome inline SVG icons for dark pages without white box", () => {
    const smallIcon =
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path d="M2 10h16" stroke="#111827" fill="none"/></svg>';
    const darkIcon = adaptSvgForPdfTheme(smallIcon, "dark");
    expect(darkIcon.transformed).toBe(true);
    expect(darkIcon.needsLightSurface).toBe(false);
    expect(darkIcon.svgText).toContain('stroke="#cbd5e1"');
  });

  test("SVG-THEME-09/14: Option B preserves ambiguous gradient SVGs verbatim with light-surface fallback and blocks malicious active SVGs", () => {
    const gradientSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120" width="300" height="120">' +
      '<defs><linearGradient id="g1"><stop offset="0%" stop-color="#fff"/><stop offset="100%" stop-color="#94a3b8"/></linearGradient></defs>' +
      '<rect x="0" y="0" width="300" height="120" fill="url(#g1)"/>' +
      '<text x="150" y="65" fill="#1e293b" text-anchor="middle">Gradient</text></svg>';

    const gradOut = adaptSvgForPdfTheme(gradientSvg, "dark");
    expect(gradOut.transformed).toBe(false);
    expect(gradOut.svgText).toBe(gradientSvg);
    expect(gradOut.needsLightSurface).toBe(true);
    expect(gradOut.fallbackReason).toContain("gradients");

    const maliciousSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><script>alert(1)</script><text x="10" y="20">Bad</text></svg>';
    const malOut = adaptSvgForPdfTheme(maliciousSvg, "dark");
    expect(malOut.transformed).toBe(false);
    expect(malOut.fallbackReason).toContain("safety");
  });

  test("M6-06: adapts dark neutral filled <path> arrowheads and hsl() neutral labels on Dark pages while preserving chromatic hsl() series", () => {
    const hslAndFilledPathSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 160" width="420" height="160">' +
      '<path d="M180 74 L196 80 L180 86 Z" fill="#1e293b" stroke="none"/>' +
      '<path d="M40 120 L140 60 L240 90 L360 40" stroke="hsl(217, 91%, 60%)" stroke-width="3" fill="none"/>' +
      '<rect x="60" y="90" width="40" height="40" fill="hsl(160, 84%, 39%)"/>' +
      '<text x="200" y="146" fill="hsl(215, 16%, 20%)" font-size="14" text-anchor="middle">Quarter</text>' +
      "</svg>";

    expect(parseSvgColor("hsl(215, 16%, 20%)")).not.toBeNull();
    expect(parseSvgColor("hsl(160, 84%, 39%)")).not.toBeNull();

    const darkOut = adaptSvgForPdfTheme(hslAndFilledPathSvg, "dark");
    expect(darkOut.transformed).toBe(true);
    expect(darkOut.needsLightSurface).toBe(false);
    // Neutral dark filled arrowhead path lifted to #cbd5e1 and dark hsl() label lifted to #f8fafc
    expect(darkOut.svgText).toContain('fill="#cbd5e1"');
    expect(darkOut.svgText).toContain('fill="#f8fafc"');
    // Chromatic hsl() series colors preserved untouched
    expect(darkOut.svgText).toContain('stroke="hsl(217, 91%, 60%)"');
    expect(darkOut.svgText).toContain('fill="hsl(160, 84%, 39%)"');
  });
});
