export function markOversizedTableRows(
  root: HTMLElement,
  { widthMm, heightMm }: { widthMm: number; heightMm: number },
) {
  const rows = root.querySelectorAll<HTMLTableRowElement>(
    "table.pdf-table > tbody > tr",
  );
  if (!rows.length) return;
  for (const row of rows) row.removeAttribute("data-pdf-oversized-row");

  // Measure at paper width even when the browser viewport is narrower.
  const originalStyle = root.getAttribute("style");
  root.style.minWidth = `${widthMm}mm`;
  root.style.width = `${widthMm}mm`;
  const pageBodyPx = (heightMm * 96) / 25.4;
  const availableByTable = new Map<HTMLTableElement, number>();
  const oversized: HTMLTableRowElement[] = [];
  try {
    for (const row of rows) {
      const table = row.closest("table");
      if (!table) continue;
      let available = availableByTable.get(table);
      if (available === undefined) {
        available = pageBodyPx;
        for (
          let parent: HTMLTableElement | null = table;
          parent;
          parent = parent.parentElement?.closest("table.pdf-table") ?? null
        ) {
          available -= parent.tHead?.getBoundingClientRect().height ?? 0;
        }
        availableByTable.set(table, available);
      }
      // Ignore subpixel differences between layout and Chromium's page boundary.
      if (available > 0 && row.getBoundingClientRect().height > available + 1)
        oversized.push(row);
    }
  } finally {
    if (originalStyle === null) root.removeAttribute("style");
    else root.setAttribute("style", originalStyle);
  }
  for (const row of oversized) row.setAttribute("data-pdf-oversized-row", "");
}
