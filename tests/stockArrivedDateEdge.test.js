import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Stock arrived (80), the Arrived on row in a real browser at 340 and 1280: nothing past the page, the
// field 48px or taller, the row above Save, the label is the field's name, max today and min 60 days back.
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

test("Stock arrived: the Arrived on row at 340 and 1280", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    for (const width of [340, 1280]) {
      await app.open("stock", width, 900);
      await app.toHome();
      await until(`document.querySelector("[data-stock-notice]")`, "Home");
      await app.click("^See low stock$");
      await until(`document.querySelector('[data-item-filter="low"][aria-pressed="true"]')`, "39");
      await app.click("^Stock arrived$");
      await until(`document.querySelector("[data-item-tile]")`, "the item tiles");
      // Without a line: not on the phone; on rail and wide it is there from the start (stock_arrived_layout point 2).
      assert.equal(await app.evaluate(`document.querySelector("[data-arrived-on]") === null`), width === 340, `${width}: the row without a line`);
      await app.click("^Sugar, ");
      await until(`document.querySelector("[data-arrived-on] input")`, "the Arrived on row");
      const found = await app.evaluate(`(() => {
        const row = document.querySelector("[data-arrived-on]");
        const input = row.querySelector("input");
        const save = [...document.querySelectorAll("main button")].find((b) => b.offsetParent && /^Save/.test(b.textContent));
        const day = (date) => date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
        const now = new Date();
        const rect = input.getBoundingClientRect();
        return {
          type: input.type, height: rect.height, label: row.textContent.trim(),
          labelled: input.labels[0] === row, value: input.value, max: input.max, min: input.min,
          pattern: /^\\d{4}-\\d{2}-\\d{2}$/.test(input.max) && /^\\d{4}-\\d{2}-\\d{2}$/.test(input.min),
          overflow: (() => { const copy = document.createElement("input"); copy.type = "date"; copy.max = input.max; copy.min = input.min; copy.value = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)); return copy.validity.rangeOverflow; })(),
          today: day(now), back: day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60)),
          above: row.getBoundingClientRect().bottom <= save.getBoundingClientRect().top + 0.5,
          over: [...document.querySelectorAll("main *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && !el.closest(".sr-only") && (r.right > innerWidth + 1 || r.left < -1); }).length,
          page: document.documentElement.scrollWidth - innerWidth
        };
      })()`);
      assert.equal(found.type, "date");
      assert.ok(found.height >= 47.5, `${width}: field ${found.height}px`);
      assert.equal(found.label, "Arrived on");
      assert.equal(found.labelled, true);
      assert.equal(found.value, found.today);
      assert.equal(found.max, found.today);
      assert.equal(found.min, found.back);
      assert.equal(found.pattern, true, `${width}: max and min are yyyy-mm-dd`);
      assert.equal(found.overflow, true, `${width}: tomorrow is past max`);
      assert.equal(found.above, true, `${width}: the row is above Save`);
      assert.equal(found.over, 0, `${width}: something is past the edge`);
      assert.ok(found.page <= 0, `${width}: the page is ${found.page}px too wide`);
    }
  });
});
