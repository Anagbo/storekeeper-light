import assert from "node:assert/strict";
import { sleep, waitFor } from "./edgeApp.js";

// layout_v2 point 7 (V2-2) in real Edge: the Sell bar, the tab bar, the switch and the tile rows, read in one go.
// Shared by the bar, keyboard and space checks (sellBarV2, sellKeyboardV2, sellSpaceV2).

// Seeds: `items(n)` n priced items named Item 01..; `withSales` adds sales so the order is the best-seller order.
export const sellSeed = (count, sales = "") => `await setPreference("posSetupCompleted", true);
  const made = [];
  for (let n = 1; n <= ${count}; n += 1) made.push(await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500 }));
  ${sales}`;

// A tile into the sale the way a person does it: the tile, 1 on How many? (38), Add 1.
export async function addItem(app, name) {
  await app.click(`^${name}, `);
  await app.shows("Delete last digit");
  await app.click("^1$");
  await app.click("^Add 1$");
  await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="${name}"] [data-count-badge]')`), `${name} in the sale`);
}

export const SELL_STATE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const shown = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
  const bar = document.querySelector("[data-sell-bar]");
  const tabs = document.querySelector("[data-tab-bar]");
  const sw = document.querySelector('[role="radiogroup"]') ?? document.querySelector('[role="radio"]')?.parentElement;
  const header = document.querySelector("[data-pos-header]");
  const strip = document.querySelector("[data-sync-strip]");
  const vv = window.visualViewport;
  const viewBottom = vv ? vv.offsetTop + vv.height : innerHeight;
  const tiles = [...document.querySelectorAll("[data-item-tile]")].filter(shown);
  // Full rows: a row of tiles (same top) whose every tile is wholly between the header (or strip) and the first of
  // the bar, the tab bar and the visible viewport's bottom.
  const top = Math.max(box(header)?.bottom ?? 0, box(strip)?.bottom ?? 0);
  const bottom = Math.min(...[box(bar)?.top, box(tabs)?.top, viewBottom].filter((n) => typeof n === "number"));
  const rows = new Map();
  for (const tile of tiles) { const r = box(tile); const key = Math.round(r.top); rows.set(key, [...(rows.get(key) ?? []), r]); }
  const fullRows = [...rows.values()].filter((row) => row.every((r) => r.top >= top - 0.5 && r.bottom <= bottom + 0.5)).length;
  const next = bar && [...bar.querySelectorAll("button")].find((b) => /^Next/.test(b.textContent.trim()));
  const summary = document.querySelector("[data-sale-summary]");
  return {
    width: innerWidth, height: innerHeight, viewBottom, scrollWidth: document.documentElement.scrollWidth,
    bar: shown(bar) ? box(bar) : null,
    barText: bar ? bar.innerText.replace(/\\s+/g, " ").trim() : "",
    tabs: shown(tabs) ? box(tabs) : null,
    switch: shown(sw) ? box(sw) : null,
    header: box(header), strip: shown(strip) ? box(strip) : null,
    next: next && { ...box(next), text: next.textContent.trim(), disabled: next.disabled, describedBy: next.getAttribute("aria-describedby"), cut: next.scrollWidth > next.clientWidth + 0.5 },
    summary: summary && { ...box(summary), name: summary.getAttribute("aria-label"), text: summary.innerText.replace(/\\s+/g, " ").trim(), cut: [...summary.querySelectorAll("span")].some((s) => s.scrollWidth > s.clientWidth + 0.5 || s.scrollHeight > s.clientHeight + 0.5) },
    reason: (() => { const id = next?.getAttribute("aria-describedby"); const el = id && document.getElementById(id); return el ? { text: el.textContent.trim(), inBar: bar.contains(el), ...box(el) } : null; })(),
    back: [...document.querySelectorAll("main button, [data-sell-bar] button")].filter((b) => b.offsetParent && (b.getAttribute("aria-label") === "Back" || b.textContent.trim() === "Back")).length,
    heading: [...document.querySelectorAll("main h1")].map((h) => ({ text: h.textContent.trim(), visible: h.getBoundingClientRect().height > 1 && getComputedStyle(h).clip !== "rect(0px, 0px, 0px, 0px)" && !h.classList.contains("sr-only") })),
    tiles: tiles.length, tileOrder: tiles.map((t) => t.getAttribute("data-item-tile")), fullRows,
    tileHeight: tiles[0] ? box(tiles[0]).height : 0,
    sheet: shown(document.querySelector("[data-sale-sheet]")),
    focused: document.activeElement?.tagName === "INPUT"
  };
})()`;

export const readSell = async (app) => { await sleep(150); return app.evaluate(SELL_STATE); };

// The bar's hard checks (layout_v2 points 7 and 14): one row of 72px or less, directly above the tab bar's Sell
// circle clearance (V2-3b: 8px, the circle floats there), Next 56px and whole, nothing sideways, no Back on a tab root.
export function checkBar(s, at) {
  assert.ok(s.bar, `${at}: the bar shows`);
  assert.ok(s.bar.height <= 72.5, `${at}: the bar is 72px or less (${s.bar.height})`);
  assert.ok(s.tabs && Math.abs(s.bar.bottom + 8 - s.tabs.top) < 1, `${at}: the bar sits directly above the tab bar's 8px float clearance (${s.bar.bottom} vs ${s.tabs?.top})`);
  assert.ok(s.next && Math.abs(s.next.height - 56) < 0.5 && !s.next.cut && s.next.right <= s.width + 0.5, `${at}: Next is 56px and whole (${JSON.stringify(s.next)})`);
  assert.equal(s.back, 0, `${at}: no Back on the Sell tab root`);
  assert.ok(s.scrollWidth <= s.width, `${at}: nothing scrolls sideways (${s.scrollWidth})`);
}
