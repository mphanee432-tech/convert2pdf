type MathJaxCase = {
  id: string;
  representation:
    | "mathjax-tex-annotation"
    | "mathjax-assistive-mathml"
    | "mathjax-error"
    | "none";
  displayMode: boolean;
  source: string | null;
  visualTwins: number;
  diagnostic: string | null;
};

// Strictly DOM-only and self-contained; never accesses window.MathJax or page globals.
export function extractMathJaxMath() {
  const cases: MathJaxCase[] = [];
  const root = document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let nodes = 0;
  let units = 0;
  // Bound traversal before running selectors or serializing MathML.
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
    'section[data-kind="mathjax-math"]',
  )) {
    const id = section.id;
    const containers = Array.from(
      section.querySelectorAll('mjx-container[jax="CHTML"]'),
    ).filter((el) => !el.parentElement?.closest("mjx-container"));

    const container = containers[0];
    if (!container || containers.length !== 1) {
      cases.push({
        id,
        representation: "none",
        displayMode: false,
        source: null,
        visualTwins: 0,
        diagnostic:
          containers.length === 0
            ? "source-unavailable"
            : "multiple-mathjax-containers",
      });
      continue;
    }

    const displayMode = container.getAttribute("display") === "true";
    const visualTwins = container.querySelectorAll(":scope > mjx-math").length;
    const assistive = container.querySelector(":scope > mjx-assistive-mml");
    const math = assistive?.firstElementChild;

    if (
      Boolean(container.querySelector("mjx-merror")) ||
      Boolean(math?.querySelector("merror"))
    ) {
      cases.push({
        id,
        representation: "mathjax-error",
        displayMode,
        source: null,
        visualTwins,
        diagnostic: "mathjax-tex-error",
      });
      continue;
    }

    if (
      !math ||
      math.namespaceURI !== "http://www.w3.org/1998/Math/MathML" ||
      math.localName !== "math"
    ) {
      cases.push({
        id,
        representation: "none",
        displayMode,
        source: null,
        visualTwins,
        diagnostic: "assistive-mml-unavailable",
      });
      continue;
    }

    const annotations = math.querySelectorAll(
      'annotation[encoding="application/x-tex"]',
    );
    const annotation = annotations[0];
    if (annotation && annotations.length === 1) {
      cases.push({
        id,
        representation: "mathjax-tex-annotation",
        displayMode,
        source: annotation.textContent ?? "",
        visualTwins,
        diagnostic: null,
      });
      continue;
    }

    // Standard MathJax 4 CHTML exposes assistive MathML, not original TeX source.
    cases.push({
      id,
      representation: "mathjax-assistive-mathml",
      displayMode,
      source: new XMLSerializer().serializeToString(math),
      visualTwins,
      diagnostic: "tex-source-unavailable-mathml-only",
    });
  }

  return { cases, error: null };
}
