type MathCase = {
  id: string;
  representation: "literal-tex" | "serialized-mathml" | "inert-text" | "none";
  source: string | null;
  diagnostic: string | null;
};

// Self-contained so Playwright can execute it directly in the fixture document.
export function extractMath() {
  const cases: MathCase[] = [];
  const root = document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let nodes = 0;
  let units = 0;
  // Bound the subtree before running selectors, collecting text or serializing.
  for (let node: Node | null = root; node; node = walker.nextNode()) {
    if (++nodes > 1024) return { cases, error: "node-limit" };
    units += node.nodeValue?.length ?? 0;
    if (node instanceof Element) {
      units += node.tagName.length;
      if (node.attributes.length > 32)
        return { cases, error: "attribute-limit" };
      for (const attr of node.attributes)
        units += attr.name.length + attr.value.length;
    }
    if (units > 65536) return { cases, error: "size-limit" };
  }

  for (const section of root.querySelectorAll('section[data-kind="math"]')) {
    const id = section.id;
    const containers = section.querySelectorAll(":scope > pre");
    const pre = containers[0];
    if (!pre || containers.length !== 1) {
      cases.push({
        id,
        representation: "none",
        source: null,
        diagnostic: "source-container-unresolved",
      });
      continue;
    }
    const first = pre.firstElementChild;
    if (
      pre.children.length === 1 &&
      first?.namespaceURI === "http://www.w3.org/1998/Math/MathML" &&
      first.localName === "math"
    ) {
      cases.push({
        id,
        representation: "serialized-mathml",
        source: new XMLSerializer().serializeToString(first),
        diagnostic: "dom-serialization",
      });
      continue;
    }
    // The fixture explicitly pairs one hidden visual with one literal source.
    const marked = pre.querySelector(":scope > code[data-source]");
    const paired =
      pre.children.length === 2 &&
      marked?.childNodes.length === 1 &&
      marked.firstChild?.nodeType === Node.TEXT_NODE &&
      pre.querySelector(':scope > span[data-visual][aria-hidden="true"]') !==
        null;
    if (pre.children.length && !paired) {
      cases.push({
        id,
        representation: "none",
        source: null,
        diagnostic: "unsupported-dom",
      });
      continue;
    }
    const source = (paired ? marked : pre).textContent;
    if (
      !source ||
      source === "[visual equation; original source unavailable]"
    ) {
      cases.push({
        id,
        representation: "none",
        source: null,
        diagnostic: "source-unavailable",
      });
    } else if (/^\s*<[a-z][\w:-]*\b/iu.test(source)) {
      cases.push({
        id,
        representation: "inert-text",
        source,
        diagnostic: "markup-text-only",
      });
    } else {
      cases.push({
        id,
        representation: "literal-tex",
        source,
        diagnostic: "syntax-unvalidated",
      });
    }
  }
  return { cases, error: null };
}
