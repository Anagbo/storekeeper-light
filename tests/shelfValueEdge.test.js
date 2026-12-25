import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.stock_leftovers points 4 and 5 in real Edge: the card Money on your shelf at the top of the Stock screen
// at 340, 800 and 1280. Long names and large amounts, so anything that can run out of the card does. SHOTS=<folder>
// keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";

// 11 items of 10,000 bottles, at 999.99 and one pesewa less for each next one, and one item with no cost.
async function seed(name) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  for (let number = 0; number < 12; number += 1) {
    const item = await createProduct({ name: `${name} ${number + 10}`, pricePesewas: 150_000, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10_000_000, unitCostPesewas: number === 11 ? null : 99_999 - number }] });
  }
}
// 10,000 x (11 x 99,999 - 55) pesewas.
const TOTAL = "₵109,993,400.00";

const MEASURE = (count) => `(() => {
  const card = document.querySelector("[data-shelf-list]");
  const rows = card ? [...card.querySelectorAll("[data-shelf-row]")] : [];
  if (rows.length !== ${count} || !card.querySelector("[data-shelf-total]").textContent.includes("₵1")) return null;
  const box = (el) => el.getBoundingClientRect();
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const leaves = [...card.querySelectorAll("*")].filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const total = card.querySelector("[data-shelf-total]");
  const more = card.querySelector("[data-show-more]");
  const own = box(card);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    total: { text: text(total), size: parseFloat(getComputedStyle(total).fontSize), cut: total.scrollWidth > total.clientWidth + 1 },
    noCost: text(card.querySelector("[data-shelf-no-cost]")),
    first: text(rows[0]),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    outside: [...card.querySelectorAll("*")].filter((el) => { const b = box(el); return b.left < own.left - 0.5 || b.right > own.right + 0.5 || b.bottom > own.bottom + 0.5; }).map(text),
    outsideRow: rows.flatMap((row) => { const r = box(row); return [...row.querySelectorAll("*")].filter((el) => { const b = box(el); return b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5; }).map(text); }),
    // S4 (24 Dec 2026): the amount is always at the right of the name, on the phone too; a long name wraps beside it.
    notBeside: rows.filter((row) => { const r = box(row), name = box(row.querySelector("[data-row-name]")), amount = box(row.querySelector("[data-row-fact]")); return amount.left < name.right || amount.top > name.bottom || amount.bottom < name.top || Math.abs(amount.right - r.right) > 6; }).map(text),
    left: own.left, right: own.right,
    rowHeight: Math.min(...rows.map((row) => box(row).height)),
    more: more ? { height: box(more).height, width: box(more).width } : null,
    beside: own.right < box(document.querySelector("[data-run-out-list]")).left && own.top === box(document.querySelector("[data-run-out-list]")).top,
    above: own.bottom <= box(document.querySelector("[data-run-out-list]")).top
  };
})()`;

const tap = (app, selector, what) => waitFor(() => app.evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el || !el.offsetParent) return false;
  el.scrollIntoView({ block: "center" });
  el.click();
  return true;
})()`), what);

test("the card Money on your shelf in Edge at 340, 360, 800 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { shelf: `await (${seed})(${JSON.stringify(NAME)});` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [360, 740], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("shelf", width, height);
      await app.tab("Money");
      await tap(app, "[data-more-details-row]", `${at}: More details`);
      await tap(app, '[data-details-group="HowMyStockFared"]', `${at}: Stock`);
      const check = async (count) => {
        const card = await waitFor(() => app.evaluate(MEASURE(count)), `${at}: ${count} rows`);
        assert.ok(card.scrollWidth <= card.innerWidth, `${at}: no sideways scroll (${card.scrollWidth})`);
        assert.ok(card.left >= 0 && card.right <= width, `${at}: the card is inside the screen`);
        assert.deepEqual(card.outside, [], `${at}: nothing outside the card`);
        assert.deepEqual(card.outsideRow, [], `${at}: nothing outside its row`);
        assert.deepEqual(card.notBeside, [], `${at}: the amount is at the right of the name`);
        assert.deepEqual(card.small, [], `${at}: no text under 17px`);
        assert.ok(card.rowHeight >= 44, `${at}: strips are 44px or taller (${card.rowHeight})`);
        // rules_global.wide_v2 F (23 Dec 2026): from 1024px the two cards are beside each other.
        assert.ok(width === 1280 ? card.beside : card.above, `${at}: above Running out soon, wide at its left`);
        assert.equal(card.total.text, TOTAL, at);
        assert.equal(card.total.cut, false, `${at}: the total is not cut`);
        assert.equal(card.total.size, 19, `${at}: the total is on the title row, as large as the title (rules_global.strips point 8)`);
        assert.equal(card.noCost, "1 item with no cost is not counted.", at);
        return card;
      };
      const card = await check(5);
      assert.equal(card.first, `${NAME} 10₵9,999,900.00`, at);
      assert.ok(card.more.height >= 48, `${at}: Show more is 48px or taller (${card.more.height})`);
      // rules_global.list_limit: the list column's width on the phone, 240px at most on wide.
      assert.ok(width < 768 || card.more.width <= 240, `${at}: Show more is not stretched (${card.more.width})`);
      if (SHOTS) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(SHOTS, `shelf-${width}.png`), Buffer.from(data, "base64"));
      }
      await tap(app, "[data-shelf-list] [data-show-more]", `${at}: Show more`);
      await check(10);
      await tap(app, "[data-shelf-list] [data-show-more]", `${at}: Show more again`);
      assert.equal((await check(11)).more, null, at);
    }
  });
});
