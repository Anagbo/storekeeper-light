import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Stock arrived (80), cost price check, in a real browser at 340 and 1280: a line with “Paid for one”,
// “New selling price” and the warning “Selling price is not above the cost.”: nothing past the page,
// both fields 48px or taller, the warning a normal reading size (15px or more), the price field under the cost.
const SEEDS = {
  stock: `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  await startShops();
  await saveShopName("My shop");
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: { trackStock: true, unit: "kg", lowStockAtMilli: 5000, countedQuantityMilli: 2500 } });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 3000 } });`
};

const COST_INPUT = `document.querySelector("[data-line-cost] input")`;

test("Stock arrived: the cost, the New selling price and the warning at 340 and 1280", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    for (const width of [340, 1280]) {
      await app.open("stock", width, 900);
      await until(`document.querySelector("[data-stock-notice]")`, "Home");
      await app.click("^See low stock$");
      await until(`document.querySelector('[data-item-filter="low"][aria-pressed="true"]')`, "39");
      await app.click("^Stock arrived$");
      await until(`document.querySelector("[data-item-tile]")`, "the item tiles");
      await app.click("^Sugar, ");
      await until(`document.querySelector("[data-line-cost] input")`, "the Paid for one field");
      assert.equal(await app.evaluate(`document.querySelector("[data-line-price]") === null`), true, `${width}: no price field while Paid for one is empty`);
      await waitFor(() => app.evaluate(`(() => { const f = ${COST_INPUT}; if (!f || !f.offsetParent) return false; f.focus(); f.select(); return true; })()`), "the cost field");
      await app.type("2000");
      await until(`document.querySelector("[data-line-price] input") && document.querySelector("[data-cost-price-warning]")`, "the price field and the warning");
      const found = await app.evaluate(`(() => {
        const line = document.querySelector("[data-stock-line]");
        const cost = line.querySelector("[data-line-cost] [data-money-field]").getBoundingClientRect();
        const price = line.querySelector("[data-line-price] [data-money-field]").getBoundingClientRect();
        const input = line.querySelector("[data-line-price] input");
        const warning = line.querySelector("[data-cost-price-warning]");
        const warn = warning.getBoundingClientRect();
        return {
          priceLabel: line.querySelector("[data-line-price]").firstElementChild.textContent.trim(),
          name: input.getAttribute("aria-label"), placeholder: input.placeholder,
          costH: cost.height, priceH: price.height, priceBelowCost: price.top >= cost.bottom - 0.5,
          warningText: warning.textContent.trim(), warningSize: parseFloat(getComputedStyle(warning).fontSize), warningBelowPrice: warn.top >= price.bottom - 0.5,
          warningRight: warn.right, warningLeft: warn.left,
          over: [...document.querySelectorAll("main *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && !el.closest(".sr-only") && (r.right > innerWidth + 1 || r.left < -1); }).length,
          page: document.documentElement.scrollWidth - innerWidth
        };
      })()`);
      assert.equal(found.priceLabel, "New selling price");
      assert.match(found.name, /^New selling price Sugar, /);
      assert.equal(found.placeholder, "1,045.00");
      assert.ok(found.costH >= 47.5, `${width}: cost ${found.costH}px`);
      assert.ok(found.priceH >= 47.5, `${width}: price ${found.priceH}px`);
      assert.equal(found.priceBelowCost, true, `${width}: the price field is under the cost`);
      assert.equal(found.warningText, "Selling price is not above the cost.");
      assert.ok(found.warningSize >= 15, `${width}: warning ${found.warningSize}px`);
      assert.equal(found.warningBelowPrice, true, `${width}: the warning is under the fields`);
      assert.ok(found.warningRight <= width + 1 && found.warningLeft >= -1, `${width}: the warning is inside the page`);
      assert.equal(found.over, 0, `${width}: something is past the edge`);
      assert.ok(found.page <= 0, `${width}: the page is ${found.page}px too wide`);
    }
  });
});
