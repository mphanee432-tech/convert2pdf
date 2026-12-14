import type { PdfTheme } from "./reconstruct";

export type RgbColor = {
  r: number;
  g: number;
  b: number;
  a: number;
};

export type SvgThemeAdaptationResult = {
  svgText: string;
  transformed: boolean;
  needsLightSurface: boolean;
  fallbackReason?: string;
};

const MAX_SVG_THEME_BYTES = 262_144;
const MAX_SVG_THEME_TOKENS = 12_000;
const MIN_TEXT_CONTRAST = 4.5;
const MIN_STROKE_CONTRAST = 3.0;

const LIGHT_PAGE_BG: RgbColor = { r: 255, g: 255, b: 255, a: 1 };
const DARK_PAGE_BG: RgbColor = { r: 15, g: 23, b: 42, a: 1 };
const DARK_INK_HEX = "#0f172a";
const LIGHT_INK_HEX = "#f8fafc";
const DARK_STROKE_HEX = "#334155";
const LIGHT_STROKE_HEX = "#cbd5e1";
const DARK_CARD_HEX = "#1e293b";
const DARK_CARD_BORDER_HEX = "#475569";

const DARK_INK_RGB: RgbColor = { r: 15, g: 23, b: 42, a: 1 };
const LIGHT_INK_RGB: RgbColor = { r: 248, g: 250, b: 252, a: 1 };
const DARK_CARD_RGB: RgbColor = { r: 30, g: 41, b: 59, a: 1 };

const NAMED_COLORS: Readonly<Record<string, RgbColor>> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  gray: { r: 128, g: 128, b: 128, a: 1 },
  grey: { r: 128, g: 128, b: 128, a: 1 },
  lightgray: { r: 211, g: 211, b: 211, a: 1 },
  lightgrey: { r: 211, g: 211, b: 211, a: 1 },
  darkgray: { r: 169, g: 169, b: 169, a: 1 },
  darkgrey: { r: 169, g: 169, b: 169, a: 1 },
  dimgray: { r: 105, g: 105, b: 105, a: 1 },
  dimgrey: { r: 105, g: 105, b: 105, a: 1 },
  silver: { r: 192, g: 192, b: 192, a: 1 },
  whitesmoke: { r: 245, g: 245, b: 245, a: 1 },
  gainsboro: { r: 220, g: 220, b: 220, a: 1 },
  slategray: { r: 112, g: 128, b: 144, a: 1 },
  slategrey: { r: 112, g: 128, b: 144, a: 1 },
  darkslategray: { r: 47, g: 79, b: 79, a: 1 },
  darkslategrey: { r: 47, g: 79, b: 79, a: 1 },
};

const FORBIDDEN_SVG_SECURITY_RE =
  /<\s*(?:script|foreignObject|iframe|object|embed|style|audio|video|applet|base|link|meta)\b|\bon[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:|url\s*\(\s*['"]?(?!#)/iu;

const FORBIDDEN_EXTERNAL_HREF_RE =
  /\b(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/iu;

const AMBIGUOUS_SVG_FEATURE_RE =
  /<\s*(?:linearGradient|radialGradient|pattern|filter|mask)\b|\b(?:fill|stroke)\s*=\s*"\s*url\s*\(/iu;

export function parseSvgColor(raw: string | undefined): RgbColor | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (
    !v ||
    v === "none" ||
    v === "transparent" ||
    v === "inherit" ||
    v === "currentcolor" ||
    v.startsWith("url(")
  ) {
    return null;
  }
  const named = NAMED_COLORS[v];
  if (named) return { ...named };

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/u.exec(v);
  if (hex) {
    const d = hex[1]!;
    if (d.length === 3 || d.length === 4) {
      return {
        r: Number.parseInt(d[0]! + d[0]!, 16),
        g: Number.parseInt(d[1]! + d[1]!, 16),
        b: Number.parseInt(d[2]! + d[2]!, 16),
        a: d.length === 4 ? Number.parseInt(d[3]! + d[3]!, 16) / 255 : 1,
      };
    }
    return {
      r: Number.parseInt(d.slice(0, 2), 16),
      g: Number.parseInt(d.slice(2, 4), 16),
      b: Number.parseInt(d.slice(4, 6), 16),
      a: d.length === 8 ? Number.parseInt(d.slice(6, 8), 16) / 255 : 1,
    };
  }

  const rgb =
    /^rgba?\(\s*([0-9.]+%?)\s*[, ]\s*([0-9.]+%?)\s*[, ]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/u.exec(
      v,
    );
  if (rgb) {
    const chan = (s: string) =>
      s.endsWith("%")
        ? Math.min(255, Math.max(0, (Number.parseFloat(s) / 100) * 255))
        : Math.min(255, Math.max(0, Number.parseFloat(s)));
    const alphaRaw = rgb[4];
    const a =
      alphaRaw === undefined
        ? 1
        : alphaRaw.endsWith("%")
          ? Math.min(1, Math.max(0, Number.parseFloat(alphaRaw) / 100))
          : Math.min(1, Math.max(0, Number.parseFloat(alphaRaw)));
    return { r: chan(rgb[1]!), g: chan(rgb[2]!), b: chan(rgb[3]!), a };
  }

  const hsl =
    /^hsla?\(\s*([+-]?[0-9.]+)(?:deg)?\s*[, ]\s*([0-9.]+)%\s*[, ]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/u.exec(
      v,
    );
  if (hsl) {
    const h = (((Number.parseFloat(hsl[1]!) % 360) + 360) % 360) / 360;
    const s = Math.min(1, Math.max(0, Number.parseFloat(hsl[2]!) / 100));
    const l = Math.min(1, Math.max(0, Number.parseFloat(hsl[3]!) / 100));
    const alphaRaw = hsl[4];
    const a =
      alphaRaw === undefined
        ? 1
        : alphaRaw.endsWith("%")
          ? Math.min(1, Math.max(0, Number.parseFloat(alphaRaw) / 100))
          : Math.min(1, Math.max(0, Number.parseFloat(alphaRaw)));
    if (s === 0) {
      const ch = Math.round(l * 255);
      return { r: ch, g: ch, b: ch, a };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t: number) => {
      const tt = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    return {
      r: Math.round(hue2rgb(h + 1 / 3) * 255),
      g: Math.round(hue2rgb(h) * 255),
      b: Math.round(hue2rgb(h - 1 / 3) * 255),
      a,
    };
  }

  return null;
}

export function relativeLuminance(c: RgbColor): number {
  const lin = (v: number) => {
    const s = Math.min(255, Math.max(0, v)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

export function compositeOver(fg: RgbColor, bg: RgbColor): RgbColor {
  const a = Math.min(1, Math.max(0, fg.a));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

export function computeContrastRatio(fg: RgbColor, bg: RgbColor): number {
  const effFg = fg.a < 1 ? compositeOver(fg, bg) : fg;
  const l1 = relativeLuminance(effFg);
  const l2 = relativeLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function colorChroma(c: RgbColor): number {
  return (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255;
}

function isNeutralColor(c: RgbColor): boolean {
  return colorChroma(c) <= 0.14;
}

function isSafeSvgMarkup(svgText: string): boolean {
  const trimmed = svgText.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_SVG_THEME_BYTES ||
    !/^<svg(?:\s[^<>]*)?>/iu.test(trimmed) ||
    !/<\/svg>$/iu.test(trimmed)
  ) {
    return false;
  }
  if (
    FORBIDDEN_SVG_SECURITY_RE.test(trimmed) ||
    FORBIDDEN_EXTERNAL_HREF_RE.test(trimmed)
  ) {
    return false;
  }
  return true;
}

type ParsedAttr = {
  name: string;
  value: string;
};

type PaintContext = {
  tag: string;
  fill?: string;
  stroke?: string;
  color?: string;
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  tx: number;
  ty: number;
  textX?: number;
  textY?: number;
  inDefsOrMarker: boolean;
  inMarker: boolean;
};

type PaintedBox = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  color: RgbColor;
};

function parseAttrs(rawAttrs: string): ParsedAttr[] {
  const attrs: ParsedAttr[] = [];
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    attrs.push({
      name: m[1]!,
      value: m[2] ?? m[3] ?? "",
    });
  }
  return attrs;
}

function getAttr(
  attrs: readonly ParsedAttr[],
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const a of attrs) {
    if (a.name.toLowerCase() === lower) return a.value;
  }
  return undefined;
}

function setAttr(attrs: ParsedAttr[], name: string, value: string): void {
  const lower = name.toLowerCase();
  for (const a of attrs) {
    if (a.name.toLowerCase() === lower) {
      a.value = value;
      return;
    }
  }
  attrs.push({ name, value });
}

function readInlineStyleProp(
  style: string | undefined,
  prop: string,
): string | undefined {
  if (!style) return undefined;
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "iu");
  const m = re.exec(style);
  return m?.[1]?.trim();
}

function replaceInlineStyleProp(
  style: string,
  prop: string,
  newValue: string,
): string {
  const re = new RegExp(`((?:^|;)\\s*${prop}\\s*:\\s*)([^;]+)`, "iu");
  if (re.test(style)) {
    return style.replace(re, `$1${newValue}`);
  }
  return style;
}

function setPaintProp(
  attrs: ParsedAttr[],
  prop: "fill" | "stroke",
  newValue: string,
): void {
  const style = getAttr(attrs, "style");
  if (style && readInlineStyleProp(style, prop) !== undefined) {
    setAttr(attrs, "style", replaceInlineStyleProp(style, prop, newValue));
  }
  setAttr(attrs, prop, newValue);
}

function parseTranslate(transform: string | undefined): {
  tx: number;
  ty: number;
  complex: boolean;
} {
  if (!transform || !transform.trim()) {
    return { tx: 0, ty: 0, complex: false };
  }
  const t = transform.trim();
  const m = /^translate\(\s*([0-9.+-]+)(?:[\s,]+([0-9.+-]+))?\s*\)$/iu.exec(t);
  if (m) {
    const tx = Number.parseFloat(m[1]!);
    const ty = m[2] !== undefined ? Number.parseFloat(m[2]) : 0;
    if (Number.isFinite(tx) && Number.isFinite(ty)) {
      return { tx, ty, complex: false };
    }
  }
  return { tx: 0, ty: 0, complex: true };
}

function parseShapeBox(
  tag: string,
  attrs: readonly ParsedAttr[],
  tx: number,
  ty: number,
  vbW: number,
  vbH: number,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const num = (name: string, fallback?: number) => {
    const raw = getAttr(attrs, name)?.trim();
    if (!raw) return fallback;
    if (raw === "100%") {
      return name === "width" ? vbW : name === "height" ? vbH : fallback;
    }
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  };

  if (tag === "rect") {
    const x = num("x", 0)!;
    const y = num("y", 0)!;
    const w = num("width");
    const h = num("height");
    if (w === undefined || h === undefined || w <= 0 || h <= 0) return null;
    return { minX: x + tx, minY: y + ty, maxX: x + w + tx, maxY: y + h + ty };
  }
  if (tag === "circle") {
    const cx = num("cx", 0)!;
    const cy = num("cy", 0)!;
    const r = num("r");
    if (r === undefined || r <= 0) return null;
    return {
      minX: cx - r + tx,
      minY: cy - r + ty,
      maxX: cx + r + tx,
      maxY: cy + r + ty,
    };
  }
  if (tag === "ellipse") {
    const cx = num("cx", 0)!;
    const cy = num("cy", 0)!;
    const rx = num("rx");
    const ry = num("ry");
    if (rx === undefined || ry === undefined || rx <= 0 || ry <= 0) return null;
    return {
      minX: cx - rx + tx,
      minY: cy - ry + ty,
      maxX: cx + rx + tx,
      maxY: cy + ry + ty,
    };
  }
  if (tag === "polygon") {
    const pts = getAttr(attrs, "points");
    if (!pts) return null;
    const nums = pts
      .trim()
      .split(/[\s,]+/u)
      .map(Number.parseFloat)
      .filter(Number.isFinite);
    if (nums.length < 6) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const px = nums[i]! + tx;
      const py = nums[i + 1]! + ty;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null;
  }
  return null;
}

function serializeTag(
  tag: string,
  attrs: readonly ParsedAttr[],
  selfClosing: boolean,
): string {
  const attrStr = attrs
    .map(
      (a) =>
        ` ${a.name}="${a.value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}"`,
    )
    .join("");
  return selfClosing ? `<${tag}${attrStr}/>` : `<${tag}${attrStr}>`;
}

function conservativeNeedsLightSurface(svgText: string): boolean {
  const trimmed = svgText.trim();
  const rootMatch = /^<svg\b([^>]*)>\s*<rect\b([^>]*)>/iu.exec(trimmed);
  if (rootMatch) {
    const svgAttrs = parseAttrs(rootMatch[1] ?? "");
    const rectAttrs = parseAttrs(rootMatch[2] ?? "");
    const fill = parseSvgColor(getAttr(rectAttrs, "fill"));
    const vbRaw = getAttr(svgAttrs, "viewBox");
    const vbParts = vbRaw
      ?.trim()
      .split(/[\s,]+/u)
      .map(Number.parseFloat);
    const svgW =
      vbParts && vbParts.length === 4 && Number.isFinite(vbParts[2])
        ? vbParts[2]!
        : Number.parseFloat(getAttr(svgAttrs, "width") ?? "");
    const svgH =
      vbParts && vbParts.length === 4 && Number.isFinite(vbParts[3])
        ? vbParts[3]!
        : Number.parseFloat(getAttr(svgAttrs, "height") ?? "");
    const rwRaw = getAttr(rectAttrs, "width")?.trim() ?? "";
    const rhRaw = getAttr(rectAttrs, "height")?.trim() ?? "";
    const rw = rwRaw === "100%" ? svgW : Number.parseFloat(rwRaw);
    const rh = rhRaw === "100%" ? svgH : Number.parseFloat(rhRaw);
    if (
      fill &&
      fill.a >= 0.85 &&
      Number.isFinite(svgW) &&
      Number.isFinite(svgH) &&
      svgW > 0 &&
      svgH > 0 &&
      rw >= svgW * 0.92 &&
      rh >= svgH * 0.92 &&
      relativeLuminance(fill) < 0.35
    ) {
      return false;
    }
  }
  const textTags = trimmed.match(/<(?:text|tspan)\b[^>]*>/giu) ?? [];
  let hasLightText = false;
  let hasDarkText = false;
  for (const tag of textTags) {
    const attrs = parseAttrs(tag.slice(tag.indexOf(" "), -1));
    const fill = parseSvgColor(
      readInlineStyleProp(getAttr(attrs, "style"), "fill") ??
        getAttr(attrs, "fill"),
    );
    if (!fill) {
      hasDarkText = true;
      continue;
    }
    const lum = relativeLuminance(fill);
    if (lum >= 0.55) hasLightText = true;
    else if (lum <= 0.35) hasDarkText = true;
  }
  return !(hasLightText && !hasDarkText);
}

/**
 * Option A (theme-aware SVG presentation) with Option B (safe fallback).
 * Operates exclusively on a temporary export-only copy of an already-sanitized SVG.
 * Never mutates UDM, stored assets, or live page DOM.
 */
export function adaptSvgForPdfTheme(
  svgText: string,
  theme: PdfTheme,
): SvgThemeAdaptationResult {
  const pageBg = theme === "dark" ? DARK_PAGE_BG : LIGHT_PAGE_BG;

  if (!isSafeSvgMarkup(svgText)) {
    return {
      svgText,
      transformed: false,
      needsLightSurface:
        theme === "dark" ? conservativeNeedsLightSurface(svgText) : false,
      fallbackReason:
        "SVG bypassed theme adaptation due to safety or size bounds.",
    };
  }

  // Option B: Gradients, patterns, filters, or masks make local contrast ambiguous -> preserve verbatim.
  if (AMBIGUOUS_SVG_FEATURE_RE.test(svgText)) {
    return {
      svgText,
      transformed: false,
      needsLightSurface:
        theme === "dark" ? conservativeNeedsLightSurface(svgText) : false,
      fallbackReason:
        "SVG uses gradients, patterns, or filters; preserved original sanitized appearance.",
    };
  }

  const tokens = svgText.match(/<[^<>]*>|[^<>]+/gu);
  if (!tokens || tokens.length > MAX_SVG_THEME_TOKENS) {
    return {
      svgText,
      transformed: false,
      needsLightSurface:
        theme === "dark" ? conservativeNeedsLightSurface(svgText) : false,
      fallbackReason:
        "SVG exceeded theme-adaptation token bound; preserved original appearance.",
    };
  }

  const stack: PaintContext[] = [];
  const paintedBoxes: PaintedBox[] = [];
  let vbMinX = 0;
  let vbMinY = 0;
  let vbW = 0;
  let vbH = 0;
  let isSmallIcon = false;
  let canvasBg: RgbColor = pageBg;
  let transformed = false;
  let complexTransformSeen = false;
  const out: string[] = [];

  for (const token of tokens) {
    if (!token.startsWith("<")) {
      out.push(token);
      continue;
    }

    const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>$/u.exec(token);
    if (closeMatch) {
      stack.pop();
      out.push(token);
      continue;
    }

    const openMatch =
      /^<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>$/u.exec(token);
    if (!openMatch) {
      out.push(token);
      continue;
    }

    const rawTag = openMatch[1]!;
    const tag = rawTag.toLowerCase();
    const rawAttrs = openMatch[2] ?? "";
    const selfClosing = openMatch[3] === "/";
    const attrs = parseAttrs(rawAttrs);
    const parent = stack[stack.length - 1];

    const style = getAttr(attrs, "style");
    const ownFill =
      readInlineStyleProp(style, "fill") ?? getAttr(attrs, "fill");
    const ownStroke =
      readInlineStyleProp(style, "stroke") ?? getAttr(attrs, "stroke");
    const ownColor =
      readInlineStyleProp(style, "color") ?? getAttr(attrs, "color");
    const ownOpacityRaw =
      readInlineStyleProp(style, "opacity") ?? getAttr(attrs, "opacity");
    const ownFillOpacityRaw =
      readInlineStyleProp(style, "fill-opacity") ??
      getAttr(attrs, "fill-opacity");
    const ownStrokeOpacityRaw =
      readInlineStyleProp(style, "stroke-opacity") ??
      getAttr(attrs, "stroke-opacity");

    const parseOp = (raw: string | undefined, fallback: number) => {
      if (!raw) return fallback;
      const n = Number.parseFloat(raw);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
    };

    const tr = parseTranslate(getAttr(attrs, "transform"));
    if (tr.complex) complexTransformSeen = true;

    const ctx: PaintContext = {
      tag,
      fill: ownFill !== undefined ? ownFill : parent?.fill,
      stroke: ownStroke !== undefined ? ownStroke : parent?.stroke,
      color: ownColor !== undefined ? ownColor : parent?.color,
      opacity: (parent?.opacity ?? 1) * parseOp(ownOpacityRaw, 1),
      fillOpacity: parseOp(ownFillOpacityRaw, parent?.fillOpacity ?? 1),
      strokeOpacity: parseOp(ownStrokeOpacityRaw, parent?.strokeOpacity ?? 1),
      tx: (parent?.tx ?? 0) + tr.tx,
      ty: (parent?.ty ?? 0) + tr.ty,
      textX: parent?.textX,
      textY: parent?.textY,
      inDefsOrMarker:
        Boolean(parent?.inDefsOrMarker) ||
        tag === "defs" ||
        tag === "marker" ||
        tag === "clippath" ||
        tag === "symbol",
      inMarker: Boolean(parent?.inMarker) || tag === "marker",
    };

    if (tag === "svg" && stack.length === 0) {
      const vbRaw = getAttr(attrs, "viewBox");
      const vbParts = vbRaw
        ?.trim()
        .split(/[\s,]+/u)
        .map(Number.parseFloat);
      const wAttr = Number.parseFloat(getAttr(attrs, "width") ?? "");
      const hAttr = Number.parseFloat(getAttr(attrs, "height") ?? "");
      if (
        vbParts &&
        vbParts.length === 4 &&
        vbParts.every(Number.isFinite) &&
        vbParts[2]! > 0 &&
        vbParts[3]! > 0
      ) {
        vbMinX = vbParts[0]!;
        vbMinY = vbParts[1]!;
        vbW = vbParts[2]!;
        vbH = vbParts[3]!;
      } else if (Number.isFinite(wAttr) && Number.isFinite(hAttr)) {
        vbW = wAttr;
        vbH = hAttr;
      }
      isSmallIcon =
        Number.isFinite(wAttr) &&
        Number.isFinite(hAttr) &&
        wAttr > 0 &&
        wAttr <= 32 &&
        hAttr > 0 &&
        hAttr <= 32;
    }

    const resolvePaint = (raw: string | undefined): RgbColor | null => {
      if (!raw) return null;
      if (raw.trim().toLowerCase() === "currentcolor") {
        return parseSvgColor(ctx.color);
      }
      return parseSvgColor(raw);
    };

    let tagModified = false;

    // 1. Small inline monochrome/neutral SVG icons on Dark PDF pages
    if (isSmallIcon && theme === "dark" && !ctx.inDefsOrMarker) {
      if (
        tag === "path" ||
        tag === "circle" ||
        tag === "rect" ||
        tag === "polygon" ||
        tag === "line" ||
        tag === "polyline"
      ) {
        const effFill = resolvePaint(
          ctx.fill ?? (ownFill === undefined ? "#000000" : undefined),
        );
        if (
          effFill &&
          isNeutralColor(effFill) &&
          computeContrastRatio(effFill, pageBg) < MIN_STROKE_CONTRAST
        ) {
          setPaintProp(attrs, "fill", LIGHT_STROKE_HEX);
          tagModified = true;
        }
        const effStroke = resolvePaint(ctx.stroke);
        if (
          effStroke &&
          isNeutralColor(effStroke) &&
          computeContrastRatio(effStroke, pageBg) < MIN_STROKE_CONTRAST
        ) {
          setPaintProp(attrs, "stroke", LIGHT_STROKE_HEX);
          tagModified = true;
        }
      }
    }

    // 2. Painted container shapes (canvas bg + internal node boxes)
    if (
      !isSmallIcon &&
      !ctx.inDefsOrMarker &&
      (tag === "rect" ||
        tag === "circle" ||
        tag === "ellipse" ||
        tag === "polygon")
    ) {
      const box = parseShapeBox(tag, attrs, ctx.tx, ctx.ty, vbW, vbH);
      const rawFill = ctx.fill;
      const parsedFill =
        rawFill === undefined
          ? { r: 0, g: 0, b: 0, a: 1 }
          : resolvePaint(rawFill);

      if (box && parsedFill) {
        const effAlpha = parsedFill.a * ctx.opacity * ctx.fillOpacity;
        const isFullCanvas =
          tag === "rect" &&
          vbW > 0 &&
          vbH > 0 &&
          box.maxX - box.minX >= vbW * 0.92 &&
          box.maxY - box.minY >= vbH * 0.92 &&
          box.minX <= vbMinX + vbW * 0.05 &&
          box.minY <= vbMinY + vbH * 0.05;

        let finalFill: RgbColor = { ...parsedFill, a: effAlpha };

        if (isFullCanvas && effAlpha >= 0.85) {
          // Neutral white/near-white full-canvas rect in Dark theme -> adapt to dark slate page bg
          if (
            theme === "dark" &&
            isNeutralColor(parsedFill) &&
            relativeLuminance(parsedFill) >= 0.85
          ) {
            setPaintProp(attrs, "fill", "#0f172a");
            finalFill = DARK_PAGE_BG;
            tagModified = true;
          }
          canvasBg = compositeOver(finalFill, pageBg);
        } else if (
          theme === "dark" &&
          isNeutralColor(parsedFill) &&
          relativeLuminance(parsedFill) >= 0.72 &&
          effAlpha >= 0.8 &&
          relativeLuminance(canvasBg) < 0.35
        ) {
          // Light neutral internal diagram card on a dark canvas -> adapt to dark card surface
          setPaintProp(attrs, "fill", DARK_CARD_HEX);
          const strokeCol = resolvePaint(ctx.stroke);
          if (
            !strokeCol ||
            (isNeutralColor(strokeCol) &&
              computeContrastRatio(strokeCol, canvasBg) < MIN_STROKE_CONTRAST)
          ) {
            setPaintProp(attrs, "stroke", DARK_CARD_BORDER_HEX);
          }
          finalFill = DARK_CARD_RGB;
          tagModified = true;
        }

        if (effAlpha >= 0.25) {
          const underBg = isFullCanvas ? pageBg : canvasBg;
          paintedBoxes.push({
            ...box,
            color: compositeOver(finalFill, underBg),
          });
        }
      }

      // Ensure neutral borders on container shapes stay visible against canvas
      const parsedStroke = resolvePaint(ctx.stroke);
      if (parsedStroke && isNeutralColor(parsedStroke)) {
        const effStroke: RgbColor = {
          ...parsedStroke,
          a: parsedStroke.a * ctx.opacity * ctx.strokeOpacity,
        };
        if (
          effStroke.a >= 0.2 &&
          computeContrastRatio(effStroke, canvasBg) < MIN_STROKE_CONTRAST
        ) {
          const targetStroke =
            relativeLuminance(canvasBg) < 0.4
              ? LIGHT_STROKE_HEX
              : DARK_STROKE_HEX;
          setPaintProp(attrs, "stroke", targetStroke);
          tagModified = true;
        }
      }
    }

    // 3. Arrows, connectors, and marker arrowheads
    if (
      !isSmallIcon &&
      (tag === "line" ||
        tag === "polyline" ||
        (tag === "path" && !ctx.inDefsOrMarker) ||
        (ctx.inMarker && (tag === "path" || tag === "polygon")))
    ) {
      const parsedStroke = resolvePaint(ctx.stroke);
      if (parsedStroke && isNeutralColor(parsedStroke)) {
        const effStroke: RgbColor = {
          ...parsedStroke,
          a: parsedStroke.a * ctx.opacity * ctx.strokeOpacity,
        };
        if (
          effStroke.a >= 0.2 &&
          computeContrastRatio(effStroke, canvasBg) < MIN_STROKE_CONTRAST
        ) {
          setPaintProp(
            attrs,
            "stroke",
            relativeLuminance(canvasBg) < 0.4
              ? LIGHT_STROKE_HEX
              : DARK_STROKE_HEX,
          );
          tagModified = true;
        }
      }
      if (ctx.inMarker || (tag === "path" && !ctx.inDefsOrMarker)) {
        const parsedFill = resolvePaint(
          ctx.inMarker ? (ctx.fill ?? "#000000") : ctx.fill,
        );
        if (parsedFill && isNeutralColor(parsedFill)) {
          const effFill: RgbColor = {
            ...parsedFill,
            a: parsedFill.a * ctx.opacity * ctx.fillOpacity,
          };
          if (
            effFill.a >= 0.2 &&
            computeContrastRatio(effFill, canvasBg) < MIN_STROKE_CONTRAST
          ) {
            setPaintProp(
              attrs,
              "fill",
              relativeLuminance(canvasBg) < 0.4
                ? LIGHT_STROKE_HEX
                : DARK_STROKE_HEX,
            );
            tagModified = true;
          }
        }
      }
    }

    // 4. Text & tspan labels — evaluate contrast against ACTUAL LOCAL SURFACE behind the label
    if (!ctx.inDefsOrMarker && (tag === "text" || tag === "tspan")) {
      const xRaw = getAttr(attrs, "x");
      const yRaw = getAttr(attrs, "y");
      const xParsed = xRaw !== undefined ? Number.parseFloat(xRaw) : NaN;
      const yParsed = yRaw !== undefined ? Number.parseFloat(yRaw) : NaN;
      const xVal = Number.isFinite(xParsed)
        ? xParsed + ctx.tx
        : (ctx.textX ?? NaN);
      const yVal = Number.isFinite(yParsed)
        ? yParsed + ctx.ty
        : (ctx.textY ?? NaN);
      if (Number.isFinite(xVal)) ctx.textX = xVal;
      if (Number.isFinite(yVal)) ctx.textY = yVal;

      let localBg = canvasBg;
      if (Number.isFinite(xVal) && Number.isFinite(yVal)) {
        const fontSize = Number.parseFloat(
          readInlineStyleProp(style, "font-size") ??
            getAttr(attrs, "font-size") ??
            "14",
        );
        const yTol = Number.isFinite(fontSize) ? fontSize * 0.45 : 6;
        // Walk backwards so the topmost enclosing shape wins
        for (let i = paintedBoxes.length - 1; i >= 0; i--) {
          const b = paintedBoxes[i]!;
          if (
            xVal >= b.minX - 2 &&
            xVal <= b.maxX + 2 &&
            yVal >= b.minY - yTol &&
            yVal <= b.maxY + yTol
          ) {
            localBg = b.color;
            break;
          }
        }
      }

      const parsedFill =
        ctx.fill === undefined
          ? { r: 0, g: 0, b: 0, a: 1 }
          : resolvePaint(ctx.fill);

      if (parsedFill) {
        const effText: RgbColor = {
          ...parsedFill,
          a: parsedFill.a * ctx.opacity * ctx.fillOpacity,
        };
        const cr = computeContrastRatio(effText, localBg);
        if (cr < MIN_TEXT_CONTRAST) {
          const darkCr = computeContrastRatio(DARK_INK_RGB, localBg);
          const lightCr = computeContrastRatio(LIGHT_INK_RGB, localBg);
          const chosen = darkCr >= lightCr ? DARK_INK_HEX : LIGHT_INK_HEX;
          setPaintProp(attrs, "fill", chosen);
          ctx.fill = chosen;
          tagModified = true;
        }
      }
    }

    if (tagModified) {
      transformed = true;
      out.push(serializeTag(rawTag, attrs, selfClosing));
    } else {
      out.push(token);
    }

    if (!selfClosing) {
      stack.push(ctx);
    }
  }

  if (complexTransformSeen && !transformed) {
    return {
      svgText,
      transformed: false,
      needsLightSurface:
        theme === "dark" ? conservativeNeedsLightSurface(svgText) : false,
      fallbackReason:
        "SVG uses complex transforms; preserved original sanitized appearance.",
    };
  }

  const resultSvg = transformed ? out.join("") : svgText;
  if (transformed && !isSafeSvgMarkup(resultSvg)) {
    return {
      svgText,
      transformed: false,
      needsLightSurface:
        theme === "dark" ? conservativeNeedsLightSurface(svgText) : false,
      fallbackReason:
        "Transformed SVG failed safety re-validation; preserved original sanitized appearance.",
    };
  }

  return {
    svgText: resultSvg,
    transformed,
    // When Option A successfully adapted the SVG for Dark theme (or canvas is dark),
    // no artificial light backing box is needed!
    needsLightSurface: false,
  };
}
