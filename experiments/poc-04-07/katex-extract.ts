type KatexCase = {
  id: string;
  representation: "katex-tex-annotation" | "katex-error" | "none";
  displayMode: boolean;
  source: string | null;
  visualTwins: number;
  diagnostic: string | null;
};

// Self-contained so Playwright can execute it directly in the rendered document.
export function extractKatexMath() {
  const cases: KatexCase[] = [];
  const root = document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let nodes = 0;
  let units = 0;
  // Bound traversal before running selectors or reading text.
  for (let node: Node | null = root; node; node = walker.nextNode()) {
    if (++nodes > 16384) return { cases, error: "node-limit" };
    units += node.nodeValue?.length ?? 0;
    if (node instanceof Element) {
      units += node.tagName.length;
      if (node.attributes.length > 32)
        return { cases, error: "attribute-limit" };
      for (const attr of node.attributes)
        units += attr.name.length + attr.value.length;
    }
    if (units > 262144) return { cases, error: "size-limit" };
  }

  for (const section of root.querySelectorAll(
    'section[data-kind="katex-math"]',
  )) {
    const id = section.id;
    const errorNode = section.querySelector(".katex-error");
    if (errorNode) {
      cases.push({
        id,
        representation: "katex-error",
        displayMode: false,
        source: null,
        visualTwins: 0,
        diagnostic: "katex-parse-error",
      });
      continue;
    }

    const katexRoots = Array.from(section.querySelectorAll(".katex")).filter(
      (el) => !el.parentElement?.closest(".katex"),
    );
    const katexRoot = katexRoots[0];
    if (!katexRoot || katexRoots.length !== 1) {
      cases.push({
        id,
        representation: "none",
        displayMode: false,
        source: null,
        visualTwins: 0,
        diagnostic:
          katexRoots.length === 0
            ? "source-unavailable"
            : "multiple-katex-roots",
      });
      continue;
    }

    const displayMode = katexRoot.closest(".katex-display") !== null;
    const annotations = katexRoot.querySelectorAll(
      '.katex-mathml math annotation[encoding="application/x-tex"]',
    );
    const visualTwins = katexRoot.querySelectorAll(
      '.katex-html[aria-hidden="true"]',
    ).length;

    const annotation = annotations[0];
    if (!annotation || annotations.length !== 1) {
      cases.push({
        id,
        representation: "none",
        displayMode,
        source: null,
        visualTwins,
        diagnostic: "annotation-unresolved",
      });
      continue;
    }

    cases.push({
      id,
      representation: "katex-tex-annotation",
      displayMode,
      source: annotation.textContent ?? "",
      visualTwins,
      diagnostic: null,
    });
  }

  return { cases, error: null };
}
