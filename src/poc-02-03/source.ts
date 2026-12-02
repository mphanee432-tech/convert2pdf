import type { Identity, Positions } from "./model";

export type Command = {
  job: string;
  sequence: number;
  url: string;
  mode: "observe" | "up" | "down" | "restore";
  identity: Identity | null;
  origins: Positions | null;
  interval: number;
  quiet: number;
  sample: number;
};

// Chrome injects a serialized copy of this function in the isolated top frame.
export async function sourceStep(command: Command) {
  const root = document.body?.firstElementChild;
  const url = new URL(location.href);
  if (
    self !== top ||
    location.href !== command.url ||
    url.hostname !== "127.0.0.1" ||
    url.protocol !== "http:" ||
    !url.port ||
    url.href !== url.origin + url.pathname ||
    !/^\/poc-02-03\/(complete|missing|unknown|infinite|stall|conflict)$/u.test(
      url.pathname,
    ) ||
    !(root instanceof HTMLElement) ||
    !root.matches('main[data-conversation-fixture="v1"]')
  )
    return null;

  const outer = root.firstElementChild;
  const view = outer?.firstElementChild?.nextElementSibling;
  const track = view?.firstElementChild;
  if (
    !(outer instanceof HTMLElement) ||
    !outer.matches("[data-poc-outer]") ||
    !(view instanceof HTMLElement) ||
    !view.matches("[data-poc-view]") ||
    !(track instanceof HTMLElement) ||
    !track.matches("[data-poc-track]")
  )
    return null;

  function sourceIdentity() {
    const expected = root?.getAttribute("data-expected");
    if (expected && expected.length > 7_500) return null;
    return {
      conversation: root?.getAttribute("data-conversation"),
      branch: root?.getAttribute("data-branch"),
      expected: expected === null ? null : expected?.split(","),
    };
  }
  const identity = sourceIdentity();
  function matchesIdentity(
    current: ReturnType<typeof sourceIdentity>,
    expected: NonNullable<typeof identity>,
  ) {
    return (
      current?.conversation === expected.conversation &&
      current?.branch === expected.branch &&
      current?.expected?.join(",") === expected.expected?.join(",")
    );
  }
  const validId = /^[a-z][a-z0-9-]{0,47}$/u;
  if (
    !identity?.conversation ||
    !validId.test(identity.conversation) ||
    !identity.branch ||
    !validId.test(identity.branch) ||
    (command.identity && !matchesIdentity(identity, command.identity))
  )
    return null;
  const branch = identity.branch;
  function currentPositions() {
    return [
      [scrollX, scrollY],
      [outer?.scrollLeft, outer?.scrollTop],
      [view?.scrollLeft, view?.scrollTop],
    ];
  }
  const origins = currentPositions();

  let settled = true;
  let expanded = 0;
  if (command.mode === "restore" && !command.origins) return null;
  if (command.mode !== "restore") {
    if (track.children.length > 20)
      return {
        job: command.job,
        sequence: command.sequence,
        error: "data-limit",
      };
    let lastMutation = performance.now();
    const observer = new MutationObserver(() => {
      lastMutation = performance.now();
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const started = performance.now();
    function expandVisible(container: HTMLElement) {
      for (const row of container.children) {
        if (
          !(row instanceof HTMLElement) ||
          row.hidden ||
          row.dataset.branch !== branch
        )
          continue;
        const button = row.firstElementChild?.nextElementSibling;
        if (
          button instanceof HTMLButtonElement &&
          button.matches(
            'button[type="button"][data-poc-expand][aria-expanded="false"]',
          ) &&
          !button.form &&
          !button.hidden &&
          !button.disabled
        ) {
          button.click();
          expanded++;
        }
      }
    }
    try {
      expandVisible(track);
      if (command.mode === "up" || command.mode === "down") {
        const pixels = Math.max(1, Math.floor(view.clientHeight * 0.75));
        view.scrollBy({
          top: command.mode === "up" ? -pixels : pixels,
          behavior: "instant",
        });
      }
      while (true) {
        await new Promise<void>((resolve) =>
          globalThis.setTimeout(resolve, command.interval),
        );
        if (track.children.length > 20)
          return {
            job: command.job,
            sequence: command.sequence,
            error: "data-limit",
          };
        const previousExpansions = expanded;
        expandVisible(track);
        const now = performance.now();
        settled =
          expanded === previousExpansions &&
          now - lastMutation >= command.quiet &&
          root.dataset.renderedTop === String(view.scrollTop) &&
          root.dataset.loading !== "yes";
        if (settled || now - started >= command.sample) break;
      }
    } finally {
      observer.disconnect();
    }
  } else if (command.origins) {
    const [windowPoint, outerPoint, viewPoint] = command.origins;
    view.scrollTo({
      left: viewPoint[0],
      top: viewPoint[1],
      behavior: "instant",
    });
    outer.scrollTo({
      left: outerPoint[0],
      top: outerPoint[1],
      behavior: "instant",
    });
    window.scrollTo({
      left: windowPoint[0],
      top: windowPoint[1],
      behavior: "instant",
    });
  }

  if (
    !root.isConnected ||
    !outer.isConnected ||
    !view.isConnected ||
    !track.isConnected ||
    location.href !== command.url ||
    !matchesIdentity(sourceIdentity(), identity)
  )
    return null;
  const messages = [];
  if (command.mode !== "restore") {
    if (track.children.length > 20)
      return {
        job: command.job,
        sequence: command.sequence,
        error: "data-limit",
      };
    for (const row of track.children) {
      if (
        !(row instanceof HTMLElement) ||
        row.hidden ||
        row.dataset.branch !== branch
      )
        continue;
      const data = row.firstElementChild;
      if (!(data instanceof HTMLElement) || !data.matches("[data-poc-text]"))
        return null;
      const walker = document.createTreeWalker(data, NodeFilter.SHOW_ALL);
      let count = 0;
      let text = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (++count > 80 || (node.nodeValue?.length ?? 0) + text.length > 4_000)
          return {
            job: command.job,
            sequence: command.sequence,
            error: "data-limit",
          };
        if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue;
      }
      messages.push({
        id: row.dataset.id,
        order: Number(row.dataset.order),
        role: row.dataset.role,
        streaming: row.dataset.streaming === "yes",
        slot: Number(row.dataset.slot),
        text,
      });
    }
  }
  return {
    job: command.job,
    sequence: command.sequence,
    identity,
    positions: command.sequence === 0 ? origins : currentPositions(),
    top: view.scrollTop <= 1,
    bottom: view.scrollHeight - view.clientHeight - view.scrollTop <= 1,
    oldest: root.dataset.oldest === "yes",
    newest: root.dataset.newest === "yes",
    loading: root.dataset.loading === "yes",
    settled,
    expanded,
    messages,
  };
}
