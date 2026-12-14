import { describe, expect, it } from "vitest";
import {
  getHostViewportBottom,
  isMessageRectBelowViewport,
} from "../../src/adapters/chatgpt/dynamic";

describe("Rule A viewport-gated flush helpers", () => {
  it("treats messages extending below viewport bottom as unvisited", () => {
    // Tall message spanning viewport (top 200, bottom 15000, viewport bottom 609)
    expect(
      isMessageRectBelowViewport(
        { top: 200, bottom: 15_000, height: 14_800 },
        609,
      ),
    ).toBe(true);
    // Message strictly below viewport (top 3000, bottom 3500, viewport bottom 609)
    expect(
      isMessageRectBelowViewport(
        { top: 3_000, bottom: 3_500, height: 500 },
        609,
      ),
    ).toBe(true);
    // Zero-height placeholder strictly below viewport (content-visibility: auto)
    expect(
      isMessageRectBelowViewport({ top: 1_200, bottom: 1_200, height: 0 }, 609),
    ).toBe(true);
  });

  it("treats messages fully inside or above viewport (within 1px tolerance) as eligible", () => {
    // Message scrolled past above viewport
    expect(
      isMessageRectBelowViewport({ top: -900, bottom: -100, height: 800 }, 609),
    ).toBe(false);
    // Message ending exactly at viewport bottom + 1px tolerance
    expect(
      isMessageRectBelowViewport({ top: 100, bottom: 610, height: 510 }, 609),
    ).toBe(false);
    // Message extending 2px past viewport bottom is still held
    expect(
      isMessageRectBelowViewport({ top: 100, bottom: 611, height: 511 }, 609),
    ).toBe(true);
    // Synthetic zero-rect layout (no layout engine) never falsely blocks
    expect(
      isMessageRectBelowViewport({ top: 0, bottom: 0, height: 0 }, 609),
    ).toBe(false);
  });

  it("computes viewport bottom correctly for document scrollers vs inner scrollers", () => {
    const scrollingElement = {
      clientHeight: 720,
      getBoundingClientRect: () => ({ bottom: 50_000 }),
    } as unknown as Element;
    const innerScroller = {
      clientHeight: 600,
      getBoundingClientRect: () => ({ bottom: 640 }),
    } as unknown as Element;
    const doc = {
      scrollingElement,
      documentElement: scrollingElement,
      body: {} as Element,
      defaultView: { innerHeight: 800 },
    } as unknown as Document;

    expect(getHostViewportBottom(scrollingElement, doc)).toBe(800);
    expect(getHostViewportBottom(innerScroller, doc)).toBe(640);
  });
});
