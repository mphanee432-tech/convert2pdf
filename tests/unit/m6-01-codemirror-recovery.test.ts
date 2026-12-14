import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  findNestedCodeScroller,
  recoverVirtualizedCodeMirror,
} from "../../src/adapters/chatgpt/codemirror";

class FakeNode {
  nodeType: number;
  nodeValue: string | null;
  parentElement: FakeElement | null = null;
  constructor(nodeType: number, nodeValue: string | null = null) {
    this.nodeType = nodeType;
    this.nodeValue = nodeValue;
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  classes: Set<string>;
  attrs: Map<string, string>;
  childNodes: FakeNode[] = [];
  isConnected = true;
  clientHeight = 0;
  scrollHeight = 0;
  scrollTop = 0;
  scrollLeft = 0;
  overflowY = "visible";
  ownerDocument: {
    defaultView: {
      getComputedStyle: (el: FakeElement) => { overflowY: string };
    };
  };
  onScroll?: () => void;

  constructor(
    tagName: string,
    opts: {
      classes?: string[];
      attrs?: Record<string, string>;
      clientHeight?: number;
      scrollHeight?: number;
      overflowY?: string;
    } = {},
  ) {
    super(1, null);
    this.tagName = tagName.toLowerCase();
    this.classes = new Set(opts.classes ?? []);
    this.attrs = new Map(Object.entries(opts.attrs ?? {}));
    this.clientHeight = opts.clientHeight ?? 0;
    this.scrollHeight = opts.scrollHeight ?? 0;
    this.overflowY = opts.overflowY ?? "visible";
    this.ownerDocument = {
      defaultView: {
        getComputedStyle: (el: FakeElement) => ({ overflowY: el.overflowY }),
      },
    };
  }

  get localName(): string {
    return this.tagName;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter(
      (n): n is FakeElement => n instanceof FakeElement,
    );
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get textContent(): string {
    return this.childNodes
      .map((n) =>
        n instanceof FakeElement ? n.textContent : (n.nodeValue ?? ""),
      )
      .join("");
  }

  append(...nodes: (FakeNode | string)[]): void {
    for (const item of nodes) {
      const node = typeof item === "string" ? new FakeNode(3, item) : item;
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }

  replaceChildren(...nodes: (FakeNode | string)[]): void {
    this.childNodes = [];
    this.append(...nodes);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  matches(selectorList: string): boolean {
    return selectorList.split(",").some((raw) => {
      const sel = raw.trim();
      if (!sel) return false;
      if (sel.startsWith(".")) return this.classes.has(sel.slice(1));
      if (sel.startsWith("[") && sel.endsWith("]")) {
        const inner = sel.slice(1, -1);
        const eq = inner.indexOf("=");
        if (eq === -1) return this.attrs.has(inner);
        const key = inner.slice(0, eq);
        const rawVal = inner.slice(eq + 1).replace(/^["']|["']$/gu, "");
        if (key.endsWith("^")) {
          const actual = this.attrs.get(key.slice(0, -1));
          return Boolean(actual && actual.startsWith(rawVal));
        }
        return this.attrs.get(key) === rawVal;
      }
      return this.tagName === sel.toLowerCase();
    });
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  contains(other: FakeNode | null): boolean {
    let cur: FakeNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  scrollTo(options: { top?: number; left?: number; behavior?: string }): void {
    const maxTop = Math.max(0, this.scrollHeight - this.clientHeight);
    if (typeof options.top === "number") {
      this.scrollTop = Math.max(0, Math.min(maxTop, options.top));
    }
    if (typeof options.left === "number") {
      this.scrollLeft = Math.max(0, options.left);
    }
    this.onScroll?.();
  }
}

const origElement = globalThis.Element;
const origNode = globalThis.Node;

beforeAll(() => {
  (globalThis as unknown as { Element: unknown }).Element = FakeElement;
  (globalThis as unknown as { Node: unknown }).Node = Object.assign(FakeNode, {
    ELEMENT_NODE: 1,
    TEXT_NODE: 3,
    COMMENT_NODE: 8,
  });
});

afterAll(() => {
  (globalThis as unknown as { Element: unknown }).Element = origElement;
  (globalThis as unknown as { Node: unknown }).Node = origNode;
});

function makePythonLines42(): string[] {
  return [
    "import os",
    "from pathlib import Path",
    "",
    "def build_payload(step: int) -> dict:",
    '    return {"step": step, "status": "ok"}',
    "",
    ...Array.from(
      { length: 29 },
      (_, idx) => `STEP_${idx + 1} = build_payload(${idx + 1})`,
    ),
    "",
    "def main() -> None:",
    "    results = [STEP_1, STEP_29]",
    '    print(f"verified {len(results)} checkpoints")',
    "",
    'if __name__ == "__main__":',
    "    main()  # R4F_FINAL_MARKER_OK",
  ];
}

function renderLinesInto(
  content: FakeElement,
  slice: string[],
  leadingGap: boolean,
  trailingGap: boolean,
): void {
  const nodes: FakeElement[] = [];
  if (leadingGap) nodes.push(new FakeElement("div", { classes: ["cm-gap"] }));
  for (const line of slice) {
    const div = new FakeElement("div", { classes: ["cm-line"] });
    if (line === "") {
      div.append(new FakeElement("br"));
    } else {
      div.append(line);
    }
    nodes.push(div);
  }
  if (trailingGap) nodes.push(new FakeElement("div", { classes: ["cm-gap"] }));
  content.replaceChildren(...nodes);
}

function buildNestedCodeDom(opts: {
  wrapperClientHeight: number;
  wrapperScrollHeight: number;
  innerClientHeight?: number;
  innerScrollHeight?: number;
  innerOverflowY?: string;
  wrapperExtra?: (wrapper: FakeElement) => void;
}) {
  const article = new FakeElement("article", {
    attrs: { "data-testid": "conversation-turn-1" },
    clientHeight: 360,
    scrollHeight: 2000,
    overflowY: "auto",
  });
  const msg = new FakeElement("div", {
    attrs: { "data-message-author-role": "assistant", "data-message-id": "a1" },
  });
  const wrapper = new FakeElement("div", {
    clientHeight: opts.wrapperClientHeight,
    scrollHeight: opts.wrapperScrollHeight,
    overflowY: "auto",
  });
  const editor = new FakeElement("div", { classes: ["cm-editor"] });
  const inner = new FakeElement("div", {
    classes: ["cm-scroller"],
    clientHeight: opts.innerClientHeight ?? 864,
    scrollHeight: opts.innerScrollHeight ?? 864,
    overflowY: opts.innerOverflowY ?? "visible",
  });
  const content = new FakeElement("div", { classes: ["cm-content"] });
  inner.append(content);
  editor.append(inner);
  wrapper.append(editor);
  opts.wrapperExtra?.(wrapper);
  msg.append(wrapper);
  article.append(msg);
  return { article, msg, wrapper, editor, inner, content };
}

describe("M6-01 Phase B3 — Virtualized CodeMirror outer wrapper & forward-progress recovery", () => {
  it("R4-F: recovers all 42 Python lines via verified outer code wrapper when .cm-scroller is non-scrollable", async () => {
    const lines = makePythonLines42();
    const { article, wrapper, content } = buildNestedCodeDom({
      wrapperClientHeight: 359,
      wrapperScrollHeight: 864,
      wrapperExtra: (w) => {
        const header = new FakeElement("div");
        header.append("python");
        const copyBtn = new FakeElement("button");
        copyBtn.append("Copy code");
        header.append(copyBtn);
        w.append(header);
      },
    });

    let articleScrolled = 0;
    article.onScroll = () => articleScrolled++;

    const renderWindow = () => {
      if (wrapper.scrollTop < 200) {
        renderLinesInto(content, lines.slice(0, 36), false, true);
      } else {
        renderLinesInto(content, lines.slice(12, 42), true, false);
      }
    };
    wrapper.onScroll = renderWindow;
    wrapper.scrollTop = 40;
    renderWindow();

    expect(findNestedCodeScroller(content as unknown as Element)).toBe(wrapper);

    const res = await recoverVirtualizedCodeMirror(
      content as unknown as Element,
      (el) => ({ value: el.textContent ?? "", hadUnsupported: false }),
      { settleMs: 1 },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lineCount).toBe(42);
      expect(res.value).toBe(lines.join("\n"));
      expect(res.value).toContain("main()  # R4F_FINAL_MARKER_OK");
    }
    expect(wrapper.scrollTop).toBe(40);
    expect(articleScrolled).toBe(0);
  });

  it("recovers trailing lines even when >4 forward scroll steps are required before virtualizer shifts", async () => {
    const lines = makePythonLines42();
    // 100px viewport -> stepPx = 55px; requires 8 forward scroll steps to reach scrollTop >= 400
    const { wrapper, content } = buildNestedCodeDom({
      wrapperClientHeight: 100,
      wrapperScrollHeight: 864,
    });

    const renderWindow = () => {
      if (wrapper.scrollTop < 400) {
        renderLinesInto(content, lines.slice(0, 36), false, true);
      } else {
        renderLinesInto(content, lines.slice(12, 42), true, false);
      }
    };
    wrapper.onScroll = renderWindow;
    wrapper.scrollTop = 0;
    renderWindow();

    const res = await recoverVirtualizedCodeMirror(
      content as unknown as Element,
      (el) => ({ value: el.textContent ?? "", hadUnsupported: false }),
      { settleMs: 1 },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lineCount).toBe(42);
      expect(res.value).toBe(lines.join("\n"));
    }
  });

  it("R4-G: rejects unsafe outer wrappers containing prose, sibling editors, or forbidden conversation boundaries", () => {
    // 1. Prose <p> outside .cm-editor
    const withProse = buildNestedCodeDom({
      wrapperClientHeight: 359,
      wrapperScrollHeight: 864,
      wrapperExtra: (w) => {
        const p = new FakeElement("p");
        p.append("Explanation paragraph");
        w.append(p);
      },
    });
    expect(
      findNestedCodeScroller(withProse.content as unknown as Element),
    ).toBeNull();

    // 2. Sibling .cm-editor inside the same wrapper
    const withSiblingEditor = buildNestedCodeDom({
      wrapperClientHeight: 359,
      wrapperScrollHeight: 864,
      wrapperExtra: (w) => {
        w.append(new FakeElement("div", { classes: ["cm-editor"] }));
      },
    });
    expect(
      findNestedCodeScroller(withSiblingEditor.content as unknown as Element),
    ).toBeNull();

    // 3. Non-scrollable wrapper -> must NOT walk up into scrollable <article>
    const nonScrollableWrapper = buildNestedCodeDom({
      wrapperClientHeight: 864,
      wrapperScrollHeight: 864,
    });
    expect(
      findNestedCodeScroller(
        nonScrollableWrapper.content as unknown as Element,
      ),
    ).toBeNull();
  });

  it("still fails truthfully with explicit omission when scroller reaches bottom without materializing trailing gap", async () => {
    const lines = makePythonLines42();
    const { content } = buildNestedCodeDom({
      wrapperClientHeight: 359,
      wrapperScrollHeight: 864,
    });

    // Broken virtualizer: never materializes lines 37..42 even at bottom
    renderLinesInto(content, lines.slice(0, 36), false, true);

    const res = await recoverVirtualizedCodeMirror(
      content as unknown as Element,
      (el) => ({ value: el.textContent ?? "", hadUnsupported: false }),
      { settleMs: 1 },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("stopped making progress");
      expect(res.partialValue.split("\n")).toHaveLength(36);
    }
  });

  it("live ChatGPT DOM repro: recovers <pre>-wrapped .cm-editor with CM6 padding-bottom virtualization (zero .cm-gap divs) and filename/SVG header", async () => {
    const lines = makePythonLines42();
    const article = new FakeElement("article", {
      attrs: { "data-testid": "conversation-turn-1" },
      clientHeight: 609,
      scrollHeight: 5000,
      overflowY: "auto",
    });
    const msg = new FakeElement("div", {
      attrs: {
        "data-message-author-role": "assistant",
        "data-message-id": "live-py-a1",
      },
    });
    // Outer scrollable code card outside <pre> (359px client / 864px scroll)
    const outerWrapper = new FakeElement("div", {
      clientHeight: 359,
      scrollHeight: 864,
      overflowY: "auto",
    });
    const header = new FakeElement("div");
    header.append("python (verify_gemini.py)");
    header.append(new FakeElement("svg"));
    const copyBtn = new FakeElement("button");
    copyBtn.append("Copy code");
    header.append(copyBtn);
    outerWrapper.append(header);

    // ChatGPT wraps .cm-editor inside <pre>
    const pre = new FakeElement("pre");
    const editor = new FakeElement("div", { classes: ["cm-editor"] });
    const inner = new FakeElement("div", {
      classes: ["cm-scroller"],
      clientHeight: 864,
      scrollHeight: 864,
      overflowY: "visible",
    });
    const content = new FakeElement("div", { classes: ["cm-content"] });
    inner.append(content);
    editor.append(inner);
    pre.append(editor);
    outerWrapper.append(pre);
    msg.append(outerWrapper);
    article.append(msg);

    let articleScrolled = 0;
    article.onScroll = () => articleScrolled++;

    // CM6 padding-based virtualization: NO .cm-gap child divs, only padding-top/padding-bottom on .cm-content
    const renderCm6PaddingWindow = () => {
      if (outerWrapper.scrollTop < 200) {
        content.attrs.set("style", "padding-top: 0px; padding-bottom: 120px;");
        renderLinesInto(content, lines.slice(0, 36), false, false);
      } else {
        content.attrs.set("style", "padding-top: 240px; padding-bottom: 0px;");
        renderLinesInto(content, lines.slice(12, 42), false, false);
      }
    };
    outerWrapper.onScroll = renderCm6PaddingWindow;
    outerWrapper.scrollTop = 40;
    renderCm6PaddingWindow();

    expect(findNestedCodeScroller(content as unknown as Element)).toBe(
      outerWrapper,
    );

    const res = await recoverVirtualizedCodeMirror(
      content as unknown as Element,
      (el) => ({ value: el.textContent ?? "", hadUnsupported: false }),
      { settleMs: 1 },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lineCount).toBe(42);
      expect(res.value).toBe(lines.join("\n"));
      expect(res.value).toContain("main()  # R4F_FINAL_MARKER_OK");
    }
    expect(outerWrapper.scrollTop).toBe(40);
    expect(articleScrolled).toBe(0);
  });
});
