const scenario = location.pathname.split("/").at(-1);
const root = document.querySelector("[data-conversation-fixture]");
const outer = document.querySelector("[data-poc-outer]");
const view = document.querySelector("[data-poc-view]");
const track = document.querySelector("[data-poc-track]");

const source = [
  ["m01", "user", "First archived question."],
  ["m02", "assistant", "తెలుగు हिन्दी العربية 中文"],
  ["m03", "user", "Repeat this line."],
  ["m04", "assistant", "Combining: e\u0301. Math: ∀x ∈ ℝ ⇒ x² ≥ 0."],
  ["m05", "user", "Repeat this line."],
  ["m06", "assistant", "Expandable answer. Full explanation."],
  ["m07", "assistant", "Streaming finished: α β γ."],
  ["m08", "user", "Code with spaces follows."],
  ["m09", "assistant", "  if (x) {\n    keep();  \n  }\n"],
  ["m10", "assistant", "Newer answer."],
  ["m11", "user", "A newer request."],
  ["m12", "assistant", "Last accessible message."],
];
if (["complete", "missing", "stall", "conflict"].includes(scenario)) {
  root.dataset.expected = "m01,m02,m03,m04,m05,m06,m07,m08,m09,m10,m11,m12";
}

const rowHeight = 70;
const slots = [];
const before = 2;
const after = 9;
let first = before;
let last = after;
let total = source.length;
let pending = false;
let expanded = false;
let streamPhase = 0;
let streamStarted = false;
let scrollEvents = 0;
let trapped = 0;
let expansionCount = 0;
root.dataset.scrollEvents = "0";
root.dataset.trapped = "0";
root.dataset.expansions = "0";
root.dataset.recycles = "0";
root.dataset.olderLoads = "0";
root.dataset.newerLoads = "0";
let recycles = 0;
let olderLoads = 0;
let newerLoads = 0;

for (let slot = 0; slot < 7; slot++) {
  const node = document.createElement("article");
  node.dataset.slot = String(slot);
  const text = document.createElement("pre");
  text.dataset.pocText = "";
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.pocExpand = "";
  button.textContent = "Show full answer";
  button.addEventListener("click", () => {
    if (node.dataset.id !== "m06" || expanded) return;
    expanded = true;
    root.dataset.expansions = String(++expansionCount);
    if (!streamStarted) {
      streamStarted = true;
      setTimeout(() => {
        streamPhase = 1;
        render();
      }, 140);
      setTimeout(() => {
        streamPhase = 2;
        render();
      }, 280);
      if (scenario !== "stall")
        setTimeout(() => {
          streamPhase = 3;
          render();
        }, 430);
    }
    render();
  });
  node.append(text, button);
  slots.push(node);
}
const inactive = document.createElement("article");
inactive.dataset.branch = "inactive";
inactive.dataset.id = "alternative";
const inactiveText = document.createElement("pre");
inactiveText.dataset.pocText = "";
inactiveText.textContent = "Inactive branch content.";
inactive.append(inactiveText);
track.append(...slots, inactive);
for (const trap of root.querySelectorAll("[data-trap]")) {
  trap.addEventListener("click", (event) => {
    event.preventDefault();
    root.dataset.trapped = String(++trapped);
  });
}

function textAt(index) {
  return (
    source[index] ?? [
      "extra-" + index,
      "assistant",
      "Synthetic infinite message " + index,
    ]
  );
}
function render() {
  root.dataset.loading = pending ? "yes" : "no";
  root.dataset.oldest = first === 0 && scenario !== "unknown" ? "yes" : "no";
  root.dataset.newest =
    last >= total && !["unknown", "infinite"].includes(scenario) ? "yes" : "no";
  track.style.height = total * rowHeight + "px";
  const start = Math.max(0, Math.floor(view.scrollTop / rowHeight) - 1);
  inactive.style.top = view.scrollTop + "px";
  for (const [index, node] of slots.entries()) {
    const position = start + index;
    const [id, role, value] = textAt(position);
    node.hidden =
      position < first ||
      position >= last ||
      (scenario === "missing" && id === "m03");
    if (!node.hidden && node.dataset.id && node.dataset.id !== id)
      root.dataset.recycles = String(++recycles);
    node.dataset.id = scenario === "conflict" && id === "m03" ? "m04" : id;
    node.dataset.order = String(position);
    node.dataset.role = role;
    node.dataset.branch = "active";
    node.dataset.streaming = id === "m07" && streamPhase < 3 ? "yes" : "no";
    node.style.top = position * rowHeight + "px";
    node.style.height = rowHeight + "px";
    const response =
      id === "m06" && !expanded
        ? "Expandable answer."
        : id === "m07" && streamPhase < 3
          ? ["Streaming…", "Streaming: α", "Streaming: α β"][streamPhase]
          : value;
    if (node.firstElementChild.textContent !== response)
      node.firstElementChild.textContent = response;
    const button = node.lastElementChild;
    button.hidden = id !== "m06";
    button.setAttribute("aria-expanded", String(expanded));
  }
  root.dataset.renderedTop = String(view.scrollTop);
}

let lastScroll = -1;
function onScroll() {
  if (lastScroll === view.scrollTop) return;
  lastScroll = view.scrollTop;
  root.dataset.scrollEvents = String(++scrollEvents);
  const top = Math.floor(view.scrollTop / rowHeight);
  const older = first > 0 && top <= first + 1;
  const newer = top + 4 >= last && (last < total || scenario === "infinite");
  if (!pending && (older || newer)) {
    pending = true;
    setTimeout(() => {
      if (older) {
        first = Math.max(0, first - 2);
        root.dataset.olderLoads = String(++olderLoads);
      } else {
        if (last >= total && scenario === "infinite") total += 3;
        last = Math.min(total, last + 3);
        root.dataset.newerLoads = String(++newerLoads);
      }
      pending = false;
      render();
    }, 125);
  }
  render();
}
view.addEventListener("scroll", onScroll);
// A background fixture may defer paint-driven scroll events.
setInterval(onScroll, 45);
render();
outer.scrollTop = 46;
view.scrollTop = 280;
render();
root.dataset.ready = "yes";
