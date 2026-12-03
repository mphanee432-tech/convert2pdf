import os from "node:os";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { extractMath } from "./extract.ts";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const oracle = JSON.parse(read("oracle.json"));
const fixture = read("fixture.html");

async function loadIsolatedFixture(page, context) {
  const events = [];
  await context.route("**/*", async (route) => {
    events.push("resource request");
    await route.abort();
  });
  page.on("dialog", async (dialog) => {
    events.push("script dialog");
    await dialog.dismiss();
  });
  page.on("pageerror", () => events.push("page error"));
  page.on("console", (message) => {
    if (message.type() === "error") events.push(message.text());
  });
  await page.setContent(fixture);
  return { events, original: await page.content() };
}

test("renders native MathML fraction and preserves math source, diagnostics and layout", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const { events, original } = await loadIsolatedFixture(page, context);
  const { cases, error } = await page.evaluate(extractMath);
  expect(error).toBeNull();
  expect(cases).toHaveLength(oracle.mathCount);
  expect(cases.map((item) => item.id)).toEqual(
    oracle.math.map((item) => item.id),
  );

  const duplicate = cases.find((item) => item.id === "duplicate");
  expect(duplicate).toEqual({
    id: "duplicate",
    representation: "literal-tex",
    source: "x^2",
    diagnostic: "syntax-unvalidated",
  });
  expect(cases.filter((item) => item.id === "duplicate")).toHaveLength(1);
  expect(cases.find((item) => item.id === "missing")).toEqual({
    id: "missing",
    representation: "none",
    source: null,
    diagnostic: "source-unavailable",
  });
  expect(cases.find((item) => item.id === "broken-mathml")).toMatchObject({
    representation: "inert-text",
    diagnostic: "markup-text-only",
  });
  expect(cases.find((item) => item.id === "unsafe")).toMatchObject({
    representation: "inert-text",
    diagnostic: "markup-text-only",
  });
  expect(cases.find((item) => item.id === "macro")).toMatchObject({
    representation: "literal-tex",
    diagnostic: "syntax-unvalidated",
  });
  expect(cases.find((item) => item.id === "broken-tex")).toMatchObject({
    representation: "literal-tex",
    diagnostic: "syntax-unvalidated",
  });

  const mathMetrics = await page.evaluate(() => {
    const rectOf = (el) => {
      const r = el.getBoundingClientRect();
      return {
        top: Number(r.top.toFixed(2)),
        bottom: Number(r.bottom.toFixed(2)),
        left: Number(r.left.toFixed(2)),
        right: Number(r.right.toFixed(2)),
        width: Number(r.width.toFixed(2)),
        height: Number(r.height.toFixed(2)),
      };
    };
    const nativeSection = document.querySelector("#native pre");
    const math = nativeSection?.querySelector("math");
    const mfrac = math?.querySelector("mfrac");
    const operands = mfrac ? Array.from(mfrac.children) : [];
    const mathStyle = math ? getComputedStyle(math) : null;
    const preStyle = nativeSection ? getComputedStyle(nativeSection) : null;

    const containers = Array.from(
      document.querySelectorAll('section[data-kind="math"]'),
    ).map((section) => {
      const pre = section.querySelector(":scope > pre");
      const style = getComputedStyle(pre);
      const r = rectOf(pre);
      const horizontalOverflow = pre.scrollWidth > pre.clientWidth + 1;
      const verticalOverflow = pre.scrollHeight > pre.clientHeight + 1;
      return {
        id: section.id,
        width: r.width,
        height: r.height,
        scrollWidth: pre.scrollWidth,
        clientWidth: pre.clientWidth,
        scrollHeight: pre.scrollHeight,
        clientHeight: pre.clientHeight,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        horizontalOverflow,
        verticalOverflow,
        clipped:
          (horizontalOverflow && style.overflowX !== "visible") ||
          (verticalOverflow && style.overflowY !== "visible"),
      };
    });

    return {
      native: {
        namespace: math?.namespaceURI ?? null,
        operandTags: operands.map((el) => el.localName),
        operandTexts: operands.map((el) => el.textContent),
        mathRect: math ? rectOf(math) : null,
        mfracRect: mfrac ? rectOf(mfrac) : null,
        numeratorRect: operands[0] ? rectOf(operands[0]) : null,
        denominatorRect: operands[1] ? rectOf(operands[1]) : null,
        containerRect: nativeSection ? rectOf(nativeSection) : null,
        mathFontFamily: mathStyle?.fontFamily ?? null,
        mathFontSize: mathStyle?.fontSize ?? null,
        preFontFamily: preStyle?.fontFamily ?? null,
        preFontSize: preStyle?.fontSize ?? null,
      },
      containers,
    };
  });

  expect(mathMetrics.native.namespace).toBe(
    "http://www.w3.org/1998/Math/MathML",
  );
  expect(mathMetrics.native.operandTags).toEqual(["mi", "mi"]);
  expect(mathMetrics.native.operandTexts).toEqual(["a", "b"]);
  expect(mathMetrics.native.mathRect.width).toBeGreaterThan(0);
  expect(mathMetrics.native.mathRect.height).toBeGreaterThan(0);
  // Native MathML stacks the numerator vertically above the denominator.
  expect(mathMetrics.native.numeratorRect.bottom).toBeLessThanOrEqual(
    mathMetrics.native.denominatorRect.top + 1,
  );
  expect(mathMetrics.native.mfracRect.height).toBeGreaterThan(
    mathMetrics.native.numeratorRect.height,
  );
  expect(mathMetrics.native.mathRect.right).toBeLessThanOrEqual(
    mathMetrics.native.containerRect.right + 1,
  );
  expect(mathMetrics.native.mathRect.bottom).toBeLessThanOrEqual(
    mathMetrics.native.containerRect.bottom + 1,
  );

  const clipped = mathMetrics.containers.filter((item) => item.clipped);
  const overflowing = mathMetrics.containers.filter(
    (item) => item.horizontalOverflow || item.verticalOverflow,
  );

  await page.screenshot({
    path: testInfo.outputPath("math-corpus.png"),
    fullPage: true,
  });

  console.log(
    "poc-04-07-03a math metrics",
    JSON.stringify({
      browser: browser.version(),
      viewport: page.viewportSize(),
      os: `${os.type()} ${os.release()} (${process.platform})`,
      native: mathMetrics.native,
      clippedCount: clipped.length,
      overflowing,
    }),
  );

  expect(clipped).toEqual([]);
  expect(
    mathMetrics.containers.filter((item) => item.horizontalOverflow),
  ).toEqual([]);
  // Record measurable vertical box overflow (e.g. stacked MathML in <pre>) without hiding it.
  expect(overflowing.every((item) => item.id === "native")).toBe(true);
  for (const container of mathMetrics.containers) {
    expect(container.width, container.id).toBeGreaterThan(0);
    expect(container.height, container.id).toBeGreaterThan(0);
  }

  expect(await page.content()).toBe(original);
  expect(await page.locator("img, script, [onerror]").count()).toBe(0);
  expect(events).toEqual([]);
});

test("preserves all 16 Unicode code-point sequences, bidi direction and non-clipped layout", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const { events, original } = await loadIsolatedFixture(page, context);

  const unicodeMetrics = await page.evaluate(() => {
    const paragraphs = Array.from(
      document.querySelectorAll('p[data-kind="unicode"]'),
    );
    return paragraphs.map((el) => {
      const style = getComputedStyle(el);
      const elRect = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const textRect = range.getBoundingClientRect();
      const text = el.textContent ?? "";
      return {
        id: el.id,
        text,
        codePoints: Array.from(text, (ch) => ch.codePointAt(0)),
        dirAttr: el.getAttribute("dir"),
        computedDirection: style.direction,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        elWidth: Number(elRect.width.toFixed(2)),
        elHeight: Number(elRect.height.toFixed(2)),
        textWidth: Number(textRect.width.toFixed(2)),
        textHeight: Number(textRect.height.toFixed(2)),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        horizontalOverflow:
          el.scrollWidth > el.clientWidth + 1 ||
          textRect.right > elRect.right + 1,
        verticalOverflow:
          el.scrollHeight > el.clientHeight + 1 ||
          textRect.bottom > elRect.bottom + 1,
      };
    });
  });

  expect(unicodeMetrics).toHaveLength(oracle.unicodeCount);
  expect(unicodeMetrics.map((item) => item.id)).toEqual(
    oracle.unicode.map((item) => item.id),
  );

  for (const [index, expected] of oracle.unicode.entries()) {
    const actual = unicodeMetrics[index];
    expect(actual.text, expected.id).toBe(expected.text);
    expect(actual.codePoints, expected.id).toEqual(expected.codePoints);
    expect(actual.elWidth, expected.id).toBeGreaterThan(0);
    expect(actual.elHeight, expected.id).toBeGreaterThan(0);
    expect(actual.textWidth, expected.id).toBeGreaterThan(0);
    expect(actual.textHeight, expected.id).toBeGreaterThan(0);
    expect(actual.horizontalOverflow, expected.id).toBe(false);
    expect(actual.verticalOverflow, expected.id).toBe(false);
  }

  const byId = Object.fromEntries(
    unicodeMetrics.map((item) => [item.id, item]),
  );
  // Decomposed e + U+0301 must stay distinct from precomposed U+00E9.
  expect(byId.decomposed.codePoints).toEqual([101, 769]);
  expect(byId.precomposed.codePoints).toEqual([233]);
  expect(byId.decomposed.text).not.toBe(byId.precomposed.text);
  // Arabic and mixed RTL/LTR resolve to RTL under dir="auto".
  expect(byId.arabic.computedDirection).toBe("rtl");
  expect(byId["mixed-bidi"].computedDirection).toBe("rtl");
  expect(byId.english.computedDirection).toBe("ltr");

  await page.screenshot({
    path: testInfo.outputPath("unicode-corpus.png"),
    fullPage: true,
  });

  console.log(
    "poc-04-07-03a unicode metrics",
    JSON.stringify({
      browser: browser.version(),
      viewport: page.viewportSize(),
      os: `${os.type()} ${os.release()} (${process.platform})`,
      cases: unicodeMetrics.map(
        ({
          id,
          computedDirection,
          fontFamily,
          fontSize,
          textWidth,
          textHeight,
          horizontalOverflow,
          verticalOverflow,
        }) => ({
          id,
          computedDirection,
          fontFamily,
          fontSize,
          textWidth,
          textHeight,
          horizontalOverflow,
          verticalOverflow,
        }),
      ),
    }),
  );

  expect(await page.content()).toBe(original);
  expect(await page.locator("img, script, [onerror]").count()).toBe(0);
  expect(events).toEqual([]);
});
