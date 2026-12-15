import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { screenMoney } from "./helpers/money.js";

// rules_global.blended_profit (33, one shop) in real Edge at 340, 360, 393, 1024 and 1280: the two-card block
// (Profit from items (counted) and Estimated profit) fits, nothing overflows, and on wide the two cards are
// equal and side by side under the money cards. Large amounts on purpose.
// S 121,233.00 (two counted lines 101,233.00 and a typed sale 20,000.00), Pc 19,233.00, other costs 500.00:
// roundHalfUp(19,233.00 × 121,233.00 / 101,233.00) − 500.00 = 22,532.75 (blended; stock bought not used).
const SEEDS = { blended: `await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 123400, costPricePesewas: 100000 });
  const rice = await createProduct({ name: "Rice", pricePesewas: 9876500, costPricePesewas: 8000000 });
  await recordCashSale({ amountPesewas: 10123300, saleItems: [
    { productId: bread.id, name: "Bread", quantityMilli: 2000, unit: "piece", unitPricePesewas: 123400 },
    { productId: rice.id, name: "Rice", quantityMilli: 1000, unit: "piece", unitPricePesewas: 9876500 }
  ] });
  await recordCashSale({ amountPesewas: 2000000 });
  await recordExpense({ amountPesewas: 3000000, paidAmountPesewas: 3000000, category: "stock", newSupplier: { name: "Kofi" }, paidWith: "cash" });
  await recordExpense({ amountPesewas: 50000, paidAmountPesewas: 50000, category: "transport", paidWith: "cash" });` };

const ESTIMATED = screenMoney(2253275);
const COUNTED = screenMoney(1923300);

const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const items = document.querySelector("[data-card=profit][data-profit-view=items]");
  const estimated = document.querySelector("[data-card=profit][data-profit-view=estimated]");
  const amounts = [items, estimated].map((card) => card.querySelectorAll("p")[1]);
  const counts = items.querySelector("button") || items.querySelector("[data-profit-counts]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    items: box(items), estimated: box(estimated),
    moneyIn: box(document.querySelector("[data-card=money-in]")), shouldHave: box(document.querySelector("[data-card=should-have-left]")),
    clipped: amounts.some((p) => p.scrollWidth > p.clientWidth + 0.5),
    countsHeight: counts ? counts.getBoundingClientRect().height : 0,
    itemsText: items.innerText.replace(/\\s+/g, " ").trim(), estimatedText: estimated.innerText.replace(/\\s+/g, " ").trim()
  };
})()`;

test("Blended profit: the two-card block fits at 340, 360, 393, 1024 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [360, 780], [393, 852], [1024, 768], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("blended", width, height);
      await app.steps(width < 768 ? ["^Open menu$", "^My money"] : ["^My money$"]);
      // The content measured: both cards with their amounts.
      await waitFor(() => app.evaluate(`(() => {
        const est = document.querySelector("[data-card=profit][data-profit-view=estimated]");
        const items = document.querySelector("[data-card=profit][data-profit-view=items]");
        return !!est && !!items && est.innerText.includes(${JSON.stringify(ESTIMATED)}) && items.innerText.includes(${JSON.stringify(COUNTED)});
      })()`), `${at}: both profit cards with their amounts`);
      await sleep(300);
      const m = await app.evaluate(MEASURE);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
      assert.equal(m.clipped, false, `${at}: no amount clipped`);
      for (const card of [m.items, m.estimated]) assert.ok(card.left >= 0 && card.right <= m.innerWidth + 0.5, `${at}: card inside the screen`);
      assert.ok(m.countsHeight >= 48, `${at}: the N of M line is a 48px target (${m.countsHeight})`);
      assert.match(m.itemsText, /^Profit from items \(counted\)/);
      assert.equal(m.estimatedText, `Estimated profit ${ESTIMATED}`, `${at}: blended, no sum line`);
      assert.ok(m.items.top >= m.shouldHave.bottom && m.estimated.top >= m.shouldHave.bottom, `${at}: under the money cards`);
      if (width < 1024) {
        assert.ok(m.estimated.top >= m.items.bottom, `${at}: stacked, counted first`);
        assert.ok(Math.abs(m.items.width - m.estimated.width) <= 1, `${at}: same width`);
        continue;
      }
      assert.ok(Math.abs(m.items.top - m.estimated.top) <= 1, `${at}: side by side`);
      assert.ok(Math.abs(m.items.height - m.estimated.height) <= 1, `${at}: equal height (${m.items.height}, ${m.estimated.height})`);
      assert.ok(Math.abs(m.items.width - m.estimated.width) <= 1, `${at}: equal width`);
      assert.ok(m.items.right <= m.estimated.left, `${at}: counted on the left`);
      assert.ok(Math.abs(m.items.left - m.moneyIn.left) <= 1 && Math.abs(m.estimated.right - m.shouldHave.right) <= 1, `${at}: the block spans the row`);
    }
  });
});
