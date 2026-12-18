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
  const float = document.querySelector("[data-tab-float-space]");
  return {
    tabTop: tabs ? tabs.getBoundingClientRect().top : null,
    floatTop: float ? float.getBoundingClientRect().top : null,
    rows: rows.map((row) => {
      const r = row.getBoundingClientRect();
      return {
        what: [...row.attributes].map((a) => a.name).filter((n) => n.startsWith("data-")).join(" ") || row.tagName,
        top: r.top, bottom: r.bottom, position: getComputedStyle(row).position,
        background: getComputedStyle(row).backgroundColor,
        borderTop: [getComputedStyle(row).borderTopWidth, getComputedStyle(row).borderTopStyle, getComputedStyle(row).borderTopColor].join(" "),
        buttons: [...row.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ name: (b.getAttribute("aria-label") || b.textContent).replace(/\\s+/g, " ").trim(), hit: hit(b) }))
      };
    })
  };
})()`;

// found: PINNED_ROWS. wantRows: how many pinned rows the screen must have (at least).
// V2-3b (layout_v2 point 5): a row ends at or above the Sell circle's float clearance (8px above the bar), so the
// circle covers none of it.
export function checkPinnedAboveTabs(found, at, { wantRows = 1 } = {}) {
  assert.ok(found.tabTop !== null, `${at}: the tab bar shows`);
  assert.ok(found.floatTop !== null && Math.abs(found.tabTop - found.floatTop - 8) < 0.6, `${at}: the 8px float clearance sits on the bar (${found.floatTop}, ${found.tabTop})`);
  assert.ok(found.rows.length >= wantRows, `${at}: ${wantRows} pinned row(s) (${JSON.stringify(found.rows)})`);
  for (const row of found.rows) {
    assert.ok(row.bottom <= found.floatTop + 0.5, `${at}: the pinned row [${row.what}] ends at or above the float clearance (${row.bottom} > ${found.floatTop})`);
    // visual_system 16b (d): a pinned bottom row is white with the 1px #E2E8F0 hairline above it.
    assert.equal(row.background, "rgb(255, 255, 255)", `${at}: the pinned row [${row.what}] is white`);
    assert.equal(row.borderTop, "1px solid rgb(226, 232, 240)", `${at}: the pinned row [${row.what}] has the 1px #E2E8F0 hairline above it`);
    for (const button of row.buttons) assert.ok(button.hit, `${at}: a tap in the centre of "${button.name}" lands on it`);
  }
}
