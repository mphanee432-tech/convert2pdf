import type { MathContent } from "../../document";

const mathNamespace = "http://www.w3.org/1998/Math/MathML";
export const mathRoot =
  "math, .katex-display, .katex, .katex-error, mjx-container, [data-math]";
const presentationTags = new Set(
  "math semantics annotation mrow mi mn mo mtext mspace ms mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mlabeledtr mtd mstack mlongdiv msgroup msrow mscarries mscarry msline".split(
    " ",
  ),
);
const fixedArity = new Map([
  ["mfrac", 2],
  ["mroot", 2],
  ["msub", 2],
  ["msup", 2],
  ["munder", 2],
  ["mover", 2],
  ["msubsup", 3],
  ["munderover", 3],
]);

export function readMath(
  element: Element,
  budget: { nodes: number; units: number },
  issue: (code: string, message: string) => void,
  signal?: AbortSignal,
): MathContent {
  const mathJax = element.matches("mjx-container");
  const katex = element.matches(".katex-display, .katex, .katex-error");
  let displayMode = element.matches(
    '.katex-display, [display="block"], mjx-container[display="true"]',
  );
  let diagnostic: string | undefined;
  function warn(code: string, message: string) {
    diagnostic ??= code;
    issue(code, message);
  }
  function unavailable(): MathContent {
    return {
      sourceKind: "unavailable",
      displayMode,
      ...(diagnostic ? { diagnostic } : {}),
    };
  }

  // Renderer twins can be hidden from ordinary text traversal. Bound their raw DOM before inspecting it.
  // For KaTeX, skip descending into the decorative visual twin (.katex-html) which readMath() never parses,
  // while keeping .katex-mathml and all semantic MathML/LaTeX descendants strictly bounded.
  let nodes = 0;
  let units = 0;
  function isDecorativeKatexHtmlTwin(node: Node): boolean {
    return (
      katex &&
      node instanceof Element &&
      node.classList.contains("katex-html") &&
      Boolean(node.parentElement?.classList.contains("katex"))
    );
  }
  function bounded(node: Node, depth: number): boolean {
    signal?.throwIfAborted();
    const size = node.nodeName.length + (node.nodeValue?.length ?? 0);
    units += size;
    budget.units -= size;
    budget.nodes--;
    if (++nodes > 4096 || budget.nodes < 0 || depth > 32) return false;
    if (isDecorativeKatexHtmlTwin(node)) {
      return units <= 65_536 && budget.units >= 0;
    }
    if (node instanceof Element) {
      if (node.attributes.length > 32) return false;
      for (const attr of node.attributes) {
        const size = attr.name.length + attr.value.length;
        units += size;
        budget.units -= size;
      }
    }
    if (units > 65_536 || budget.units < 0) return false;
    for (let child = node.firstChild; child; child = child.nextSibling)
      if (!bounded(child, depth + 1)) return false;
    return true;
  }
  if (!bounded(element, 0)) {
    warn(
      "math-limit",
      "Mathematical source exceeded the DOM inspection budget.",
    );
    return unavailable();
  }

  let candidates: Element[] = [];
  if (katex) {
    const roots = element.matches(".katex-display")
      ? [...element.querySelectorAll(":scope > .katex")]
      : [element];
    const [root] = roots;
    if (
      roots.length > 1 ||
      (root &&
        (root.querySelector(".katex") ||
          root.querySelectorAll(":scope > .katex-html").length > 1))
    ) {
      warn(
        "math-ambiguous",
        "A KaTeX wrapper contains competing equation representations.",
      );
      return unavailable();
    }
    candidates = root
      ? [...root.querySelectorAll(":scope > .katex-mathml > math")]
      : [];
  } else if (mathJax) {
    if (
      !element.matches('mjx-container[jax="CHTML"], mjx-container[jax="SVG"]')
    ) {
      warn("math-unsupported", "The MathJax representation is unsupported.");
      return unavailable();
    }
    if (
      element.querySelector("mjx-container") ||
      element.querySelectorAll(":scope > mjx-math, :scope > svg").length > 1
    ) {
      warn(
        "math-ambiguous",
        "A MathJax wrapper contains competing equation representations.",
      );
      return unavailable();
    }
    candidates = [
      ...element.querySelectorAll(":scope > mjx-assistive-mml > math"),
    ];
  } else if (element.localName === "math") candidates = [element];
  else candidates = [...element.querySelectorAll(":scope > math")];

  const nestedRoots = element.querySelectorAll("math").length;
  if (
    candidates.length > 1 ||
    nestedRoots > candidates.length - (element.localName === "math" ? 1 : 0)
  ) {
    warn(
      "math-ambiguous",
      "A mathematical wrapper contains multiple MathML roots.",
    );
    return unavailable();
  }
  const math = candidates[0];
  displayMode ||= math?.getAttribute("display") === "block";
  const rendererError =
    element.matches(".katex-error") ||
    !!element.querySelector(".katex-error, mjx-merror") ||
    !!math?.querySelector("merror");
  if (rendererError)
    warn(
      "math-malformed",
      "The source renderer reported a mathematical error.",
    );

  const annotations = math?.querySelectorAll(
    ':scope > semantics > annotation[encoding="application/x-tex" i]',
  );
  const annotation = annotations?.[0];
  let originalLatex: string | undefined;
  if ((annotations?.length ?? 0) > 1)
    warn(
      "math-ambiguous",
      "Multiple LaTeX annotations were present for one equation.",
    );
  else if (annotation) {
    if (
      annotation.namespaceURI !== mathNamespace ||
      [...annotation.childNodes].some(
        (node) => node.nodeType !== Node.TEXT_NODE,
      )
    )
      warn("math-unsupported", "A LaTeX annotation was not plain text.");
    else originalLatex = annotation.textContent ?? undefined;
  } else if (
    element.matches(".katex-error") &&
    [...element.childNodes].every((node) => node.nodeType === Node.TEXT_NODE)
  ) {
    originalLatex = element.textContent ?? undefined;
  }
  if (element.matches("[data-math][data-latex]") && !mathJax && !katex) {
    const declared = element.getAttribute("data-latex") ?? undefined;
    if (originalLatex !== undefined && declared !== originalLatex) {
      warn("math-ambiguous", "The LaTeX attribute and annotation disagree.");
      originalLatex = undefined;
    } else if (!annotation) originalLatex = declared;
  }
  if (!originalLatex?.trim()) originalLatex = undefined;

  let serialized: string | undefined;
  if (math) {
    let safe = true;
    let malformed = !math.childElementCount;
    for (const node of [math, ...math.querySelectorAll("*")]) {
      if (
        node.namespaceURI !== mathNamespace ||
        !presentationTags.has(node.localName)
      )
        safe = false;
      const arity = fixedArity.get(node.localName);
      if (arity !== undefined && node.childElementCount !== arity)
        malformed = true;
      for (const attr of node.attributes) {
        if (
          (attr.namespaceURI &&
            attr.namespaceURI !== "http://www.w3.org/2000/xmlns/" &&
            attr.namespaceURI !== "http://www.w3.org/XML/1998/namespace") ||
          /^(?:on|href$|src$|style$|altimg$|definitionurl$|intent$|base$)/iu.test(
            attr.localName,
          )
        )
          safe = false;
      }
    }
    if (malformed)
      warn(
        "math-malformed",
        "The accessible MathML contains a missing or incomplete structure.",
      );
    if (!safe)
      warn(
        "math-unsafe-mathml",
        "MathML with unsupported or active markup was omitted.",
      );
    else {
      const xml = new XMLSerializer().serializeToString(math);
      if (xml.length > 65_536)
        warn(
          "math-limit",
          "The serialized MathML exceeded the source-size budget.",
        );
      else serialized = xml;
    }
  }

  const renderer = katex || mathJax;
  if (!originalLatex && renderer && serialized)
    warn(
      "math-original-unavailable",
      "Only renderer-derived MathML was accessible.",
    );
  else if (!originalLatex && !serialized && !diagnostic)
    warn(
      "math-source-unavailable",
      "No accessible original mathematical source was found.",
    );

  return {
    sourceKind: originalLatex
      ? "latex"
      : serialized && !renderer
        ? "mathml"
        : "unavailable",
    displayMode,
    ...(originalLatex ? { originalLatex } : {}),
    ...(serialized
      ? renderer
        ? { derivedMathml: serialized }
        : { originalMathml: serialized }
      : {}),
    ...(diagnostic
      ? { diagnostic }
      : !renderer && serialized
        ? { diagnostic: "dom-serialized-mathml" }
        : {}),
  };
}
