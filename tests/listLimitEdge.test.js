import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. rules_global.list_limit and rules_global.count_tiles at 340 and 1280: Items (216), Owed, Deliveries,
// What sells and Today’s transactions show 5 rows (Items on wide: as many as fit), Show more adds 5, Show less goes
// back; 56px buttons, nothing overflows. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

async function seed() {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  await setPreference("posSetupCompleted", true);
  const items = [];
  for (let n = 1; n <= 216; n += 1) {
    items.push(await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: n === 1 ? 0 : null } }));
  }
  // Delivered 40 days ago and never sold: What sells, Not sold in 30 days. Delivered now: the deliveries of the period.
  for (let n = 1; n <= 12; n += 1) await recordStockArrived({ lines: [{ productId: items[n].id, quantityMilli: 20000, unitCostPesewas: 300 }], now: Date.now() - 40 * 86400000 });
  for (let n = 13; n <= 24; n += 1) await recordStockArrived({ lines: [{ productId: items[n].id, quantityMilli: 20000, unitCostPesewas: 300 }] });
  for (let n = 1; n <= 12; n += 1) await recordCreditSale({ name: "Person " + n, phone: "02441234" + String(10 + n), amountPesewas: 1000 * n, dueDate: "", now: Date.now() });
  for (let n = 1; n <= 8; n += 1) await recordCashSale({ amountPesewas: 100 * n });
}

const MEASURE = (rows) => `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const shown = [...document.querySelectorAll(${JSON.stringify(rows)})].filter((el) => el.offsetParent);
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { height: r.height, width: r.width, left: r.left, right: r.right, top: r.top }; };
  // The buttons of this list: the nearest ones around its last row (a screen may hold several lists).
  let scope = shown.at(-1);
  while (scope && !scope.querySelector("[data-list-buttons]")) scope = scope.parentElement;
  document.querySelectorAll("[data-measured]").forEach((el) => el.removeAttribute("data-measured"));
  scope?.querySelector("[data-list-buttons]").setAttribute("data-measured", "");
  const own = (selector) => scope?.querySelector("[data-measured] " + selector) ?? null;
  return {
    rows: shown.length,
    more: box(own("[data-show-more]")), less: box(own("[data-show-less]")),
    words: [...document.querySelectorAll("[data-measured] button")].map((b) => b.textContent.trim()),
    sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

const tap = (app, selector, what) => waitFor(() => app.evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el || !el.offsetParent) return false;
  el.scrollIntoView({ block: "center" });
  el.click();
  return true;
})()`), what);

const rowsAre = (app, rows, count, what) => waitFor(async () => { const m = await app.evaluate(MEASURE(rows)); return m.rows === count ? m : null; }, `${what}: ${count} rows`);

// foot: the pinned foot of wide Items, 48px high; its widths are in itemsListEndSizesEdge.test.js.
function checkButtons(at, m, width, foot = false) {
  for (const [name, b] of [["Show more", m.more], ["Show less", m.less]]) {
    if (!b) continue;
    const height = foot ? 48 : 56;
    assert.ok(b.height >= height - 0.5 && b.height <= height + 1, `${at}: ${name} is ${height}px (${b.height})`);
    assert.ok(b.left >= 0 && b.right <= width, `${at}: ${name} inside the screen`);
    if (width > 768 && !foot) assert.ok(b.width <= 240.5, `${at}: ${name} is 240px at most (${b.width})`);
  }
  assert.ok(m.sw <= m.iw, `${at}: no sideways scroll (${m.sw})`);
}

// The wide Items list opens with as many rows as its box holds, 5 at least (sweep_30b point U30(6)). Show more is in the
// foot under that box (items_page point 4, 29 Dec 2026).
async function rowsInTheBox(app, at, rows) {
  const seen = await waitFor(() => app.evaluate(`(() => {
    const area = document.querySelector("[data-items-rows]"), more = document.querySelector("[data-items-foot] [data-show-more]");
    const shown = [...document.querySelectorAll(${JSON.stringify(rows)})];
    if (!more || shown.length < 2) return null;
    const top = (el) => el.getBoundingClientRect().top;
    const now = { rows: shown.length, step: top(shown[1]) - top(shown[0]), free: area.getBoundingClientRect().bottom - shown.at(-1).getBoundingClientRect().bottom };
    const same = window.__rowsSeen === now.rows;
    window.__rowsSeen = now.rows;
    return same ? now : null;
  })()`), `${at}: the rows that fit`);
  assert.ok(seen.rows > 5, `${at}: more than 5 rows at this height (${JSON.stringify(seen)})`);
  assert.ok(seen.free >= 0 && seen.free < seen.step + 16, `${at}: the rows are in sight, with no room for another row (${JSON.stringify(seen)})`);
  return seen.rows;
}

// 5 rows (or `start`), then 5 more; `less` goes back.
async function checkList(app, at, width, rows, picture, start = 5, foot = false) {
  const first = await rowsAre(app, rows, start, at);
  assert.deepEqual(first.words, ["Show more"], `${at}: only Show more at ${start}`);
  checkButtons(at, first, width, foot);
  if (picture) {
    await app.evaluate(`document.querySelector("[data-measured]").scrollIntoView({ block: "end" }), true`);
    await shot(app, picture);
  }
  await tap(app, "[data-measured] [data-show-more]", `${at}: Show more`);
  const next = await rowsAre(app, rows, start + 5, at);
  assert.deepEqual(next.words, ["Show more", "Show less"], `${at}: both`);
  checkButtons(at, next, width, foot);
  return next;
}

const less = async (app, at, rows, start) => {
  await tap(app, "[data-measured] [data-show-less]", `${at}: Show less`);
  await rowsAre(app, rows, start, at);
};

test("the list limit and the Items count tiles at 340 and 1280", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { shop: `await (${seed})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 1000]]) {
      const wide = width > 768;
      await app.open("shop", width, height);

      await app.tab("Items");
      const rows = wide ? "[data-item-row]" : "main [data-find-group] ~ div.flex-col:not([data-list-end]) > button";
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-filter]").length === 3`), `${width}px: the tiles`);
      const tiles = await app.evaluate(`[...document.querySelectorAll("[data-item-filter]")].map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), top: r.top, height: r.height, width: r.width, right: r.right }; })`);
      // 24 items have a delivery; the other 192 have nothing on hand.
      assert.deepEqual(tiles.map((tile) => tile.text), ["216All", "0Low stock", "192None left"], `${width}px: counts and labels`);
      assert.ok(tiles.every((tile) => tile.height >= 55.5 && tile.top === tiles[0].top && tile.right <= width), `${width}px: three tiles in one row, 56px or taller (${JSON.stringify(tiles)})`);
      if (!wide) assert.ok(Math.max(...tiles.map((tile) => tile.width)) - Math.min(...tiles.map((tile) => tile.width)) <= 1, `${width}px: equal tiles`);
      if (!wide) await shot(app, "items-340");
      const start = wide ? await rowsInTheBox(app, `${width}px Items`, rows) : 5;
      await checkList(app, `${width}px Items`, width, rows, wide ? null : "items-340-show-more", start, wide);
      if (wide) await shot(app, "items-1280");
      else { await app.evaluate(`document.querySelector("[data-measured]").scrollIntoView({ block: "center" }), true`); await shot(app, "items-340-after-show-more"); }
      await less(app, `${width}px Items`, rows, start);
      await app.evaluate(`document.querySelector("main input").focus(), true`);
      await app.type("Item 1");
      await rowsAre(app, rows, start, `${width}px Items search`);

      await app.tab("Owed");
      await checkList(app, `${width}px Owed`, width, "[data-owed-person]", wide ? null : "owed-340");

      await app.tab("Money");
      await tap(app, "[data-more-details-row]", `${width}px: More details`);
      await tap(app, '[data-details-group="HowMyStockFared"]', `${width}px: Deliveries`);
      await checkList(app, `${width}px Deliveries`, width, "[data-stock-row]", wide ? null : "deliveries-340");

      await app.tab("Money");
      await sleep(200);
      if (!(await app.evaluate(`!!document.querySelector('[data-details-group="WhatSells"]')`))) await tap(app, "[data-more-details-row]", `${width}px: More details`);
      await tap(app, '[data-details-group="WhatSells"]', `${width}px: What sells`);
      await checkList(app, `${width}px What sells`, width, '[data-what-sells-list="slow"] [data-what-sells-row]', wide ? null : "what-sells-340");

      await app.menuRow("Today’s transactions");
      const today = wide ? "main table tbody tr" : "main [role=list] > [role=listitem]";
      await checkList(app, `${width}px Today’s transactions`, width, today, wide ? null : "today-340");
    }
  });
});
