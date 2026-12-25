import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.stock_leftovers points 2 and 5 in real Edge: the card Running out soon on the Stock screen at 340, 800
// and 1280. Long names and large quantities, so anything that can run out of a row does. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";

// 11 items, each delivered 40 days ago and sold on three days, with 14 days or less left.
async function seed(name) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const ago = (days) => Date.now() - days * 86_400_000 - 60_000;
  for (let number = 0; number < 11; number += 1) {
    const item = await createProduct({ name: `${name} ${number + 10}`, pricePesewas: 500, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 99_999_500 + number * 1000, unitCostPesewas: 300 }], now: ago(40) });
    for (const days of [3, 2, 1]) {
      await recordCashSale({
        amountPesewas: 15_000_000, attemptId: `run-out-${number}-${days}`, now: ago(days),
        saleItems: [{ productId: item.id, name: item.name, unit: "bottle", quantityMilli: 30_000_000, unitPricePesewas: 500, total_amount: 15_000_000 }]
      });
    }
  }
}

const MEASURE = (count) => `(() => {
  const card = document.querySelector("[data-run-out-list]");
  const rows = card ? [...card.querySelectorAll("[data-run-out-row]")] : [];
  if (rows.length !== ${count}) return null;
  const box = (el) => el.getBoundingClientRect();
  const leaves = [...card.querySelectorAll("*")].filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const more = card.querySelector("[data-show-more]");
  const own = box(card);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    first: [...rows[0].cells].map((cell) => cell.textContent.trim()),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map((el) => el.textContent.trim()),
    outside: rows.flatMap((row) => { const r = box(row); return [...row.querySelectorAll("*")].filter((el) => { const b = box(el); return b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5; }).map((el) => el.textContent.trim()); }),
    left: own.left, right: own.right,
    rowHeight: Math.min(...rows.map((row) => box(row).height)),
    more: more ? { height: box(more).height, width: box(more).width } : null,
    under: own.top >= box(document.querySelector("#stock-fared-heading")).bottom
  };
})()`;

const tap = (app, selector, what) => waitFor(() => app.evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el || !el.offsetParent) return false;
  el.scrollIntoView({ block: "center" });
  el.click();
  return true;
})()`), what);

test("the card Running out soon in Edge at 340, 800 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { runOut: `await (${seed})(${JSON.stringify(NAME)});` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("runOut", width, height);
      await app.tab("Money");
      await tap(app, "[data-more-details-row]", `${at}: More details`);
      await tap(app, '[data-details-group="HowMyStockFared"]', `${at}: Stock`);
      const check = async (count) => {
        const card = await waitFor(() => app.evaluate(MEASURE(count)), `${at}: ${count} rows`);
        assert.ok(card.scrollWidth <= card.innerWidth, `${at}: no sideways scroll (${card.scrollWidth})`);
        assert.ok(card.left >= 0 && card.right <= width, `${at}: the card is inside the screen`);
        assert.deepEqual(card.outside, [], `${at}: nothing outside its row`);
        assert.deepEqual(card.small, [], `${at}: no text under 17px`);
        assert.ok(card.rowHeight >= 48, `${at}: rows are 48px or taller (${card.rowHeight})`);
        assert.equal(card.under, true, `${at}: under How my stock fared (stock_page_order)`);
        return card;
      };
      const card = await check(5);
      // Item, Days left, Left (rules_global.column_headings point 9).
      assert.deepEqual(card.first, [`${NAME} 10`, "About 3", "9999.5 bottles"], at);
      assert.ok(card.more.height >= 48, `${at}: Show more is 48px or taller (${card.more.height})`);
      // rules_global.list_limit: the list column's width on the phone, 240px at most on wide.
      assert.ok(width === 340 || card.more.width <= 240, `${at}: Show more is not stretched (${card.more.width})`);
      if (SHOTS) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(SHOTS, `run-out-${width}.png`), Buffer.from(data, "base64"));
      }
      await tap(app, "[data-run-out-list] [data-show-more]", `${at}: Show more`);
      await check(10);
      await tap(app, "[data-run-out-list] [data-show-more]", `${at}: Show more again`);
      assert.equal((await check(11)).more, null, at);
    }
  });
});
