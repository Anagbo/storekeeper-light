import assert from "node:assert/strict";

// V2-2 H (the page column): on a screen that shows the tab bar, every row pinned to the bottom of the screen
// sits directly ABOVE the tab bar, nothing overlaps, and a tap in the centre of each of its buttons lands on that
// button. Read in the page after scrolling every scroll box to its end (the row must stay in place).
// A pinned row is anything marked data-pinned-bar, data-pos-bottom-row, data-next-bar or data-stock-buttons,
// plus any element of the page area that is position fixed or sticky to the bottom.
export const PINNED_ROWS = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  for (const el of [document.scrollingElement, ...document.querySelectorAll("*")]) if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
  const tabs = document.querySelector("[data-tab-bar]");
  const seen = new Set();
  const rows = [...document.querySelectorAll("[data-pinned-bar], [data-pos-bottom-row], [data-next-bar], [data-stock-buttons], main *")].filter((el) => {
    if (!el.offsetParent && getComputedStyle(el).position !== "fixed") return false;
    const cs = getComputedStyle(el);
    const marked = el.matches("[data-pinned-bar], [data-pos-bottom-row], [data-next-bar], [data-stock-buttons]");
    const pinned = cs.position === "fixed" || (cs.position === "sticky" && cs.bottom !== "auto");
    if (!marked && !pinned) return false;
    if (cs.display === "none" || el.closest("[role=dialog]")) return false;
    // Only the outermost pinned element counts (a marked row inside a pinned bar is the same row).
    for (let up = el.parentElement; up; up = up.parentElement) if (seen.has(up)) return false;
    seen.add(el);
    return true;
  });
  const hit = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  return {
    tabTop: tabs ? tabs.getBoundingClientRect().top : null,
    rows: rows.map((row) => {
      const r = row.getBoundingClientRect();
      return {
        what: [...row.attributes].map((a) => a.name).filter((n) => n.startsWith("data-")).join(" ") || row.tagName,
        top: r.top, bottom: r.bottom, position: getComputedStyle(row).position,
        buttons: [...row.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ name: (b.getAttribute("aria-label") || b.textContent).replace(/\\s+/g, " ").trim(), hit: hit(b) }))
      };
    })
  };
})()`;

// found: PINNED_ROWS. wantRows: how many pinned rows the screen must have (at least).
export function checkPinnedAboveTabs(found, at, { wantRows = 1 } = {}) {
  assert.ok(found.tabTop !== null, `${at}: the tab bar shows`);
  assert.ok(found.rows.length >= wantRows, `${at}: ${wantRows} pinned row(s) (${JSON.stringify(found.rows)})`);
  for (const row of found.rows) {
    assert.ok(row.bottom <= found.tabTop + 0.5, `${at}: the pinned row [${row.what}] ends at or above the tab bar (${row.bottom} > ${found.tabTop})`);
    for (const button of row.buttons) assert.ok(button.hit, `${at}: a tap in the centre of "${button.name}" lands on it`);
  }
}
