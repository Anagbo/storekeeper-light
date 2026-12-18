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

const ITEMS_SEED = { items: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });` };
const FIELD_COST = `document.querySelector("[data-cost-field] input")`;

// Edit item (40): with the cost at or above the price the warning REPLACES the helper line (one line under the
// field, nothing past the edge), amber like the Connect-it notice and not red; the helper returns below it.
test("Edit item: one line under the cost field, amber warning, at 340 and 1280", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: ITEMS_SEED, env: ENV }, async (app) => {
    for (const [width, list] of [[340, ["tab:Items"]], [1280, ["tab:Items"]]]) {
      await app.open("items", width, 900);
      await app.steps(list);
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((b) => b.offsetParent && /Bread/.test(b.innerText))`), `${width}: the Bread row`);
      await app.click("^Bread");
      await waitFor(() => app.evaluate(`!!${FIELD_COST}`), `${width}: the cost field`);
      await waitFor(() => app.evaluate(`(() => { const f = ${FIELD_COST}; if (!f || !f.offsetParent) return false; f.focus(); f.select(); return true; })()`), "the cost field");
      await app.type("9");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-cost-field] [data-cost-price-warning]")`), `${width}: the warning`);
      const found = await app.evaluate(`(() => {
        const field = document.querySelector("[data-cost-field]");
        const warning = field.querySelector("[data-cost-price-warning]");
        const box = field.querySelector("[data-money-field]").getBoundingClientRect();
        const w = warning.getBoundingClientRect();
        const style = getComputedStyle(warning);
        const [r, g, b] = style.color.match(/\\d+/g).map(Number);
        const lum = (rgb) => rgb.map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
        const bg = style.backgroundColor.match(/\\d+/g).map(Number).slice(0, 3);
        const [hi, lo] = [lum([r, g, b]), lum(bg)].sort((x, y) => y - x);
        return {
          helpers: field.querySelectorAll("[data-cost-helper]").length, warnings: field.querySelectorAll("[data-cost-price-warning]").length,
          describedBy: document.getElementById(field.querySelector("input").getAttribute("aria-describedby").split(" ")[0]) === warning,
          below: w.top >= box.bottom - 0.5, inside: w.left >= -1 && w.right <= innerWidth + 1,
          color: style.color, bg: style.backgroundColor, border: style.borderTopColor, size: parseFloat(style.fontSize), contrast: (hi + 0.05) / (lo + 0.05),
          page: document.documentElement.scrollWidth - innerWidth
        };
      })()`);
      assert.deepEqual([found.helpers, found.warnings], [0, 1], `${width}: the warning only, no helper line`);
      assert.equal(found.describedBy, true, `${width}: the field is described by the warning`);
      assert.equal(found.below, true, `${width}: the warning is under the field`);
      assert.equal(found.inside, true, `${width}: the warning is inside the page`);
      assert.equal(found.color, "rgb(146, 64, 14)", `${width}: amber notice text`);
      assert.equal(found.bg, "rgb(254, 243, 199)", `${width}: amber notice fill`);
      assert.equal(found.border, "rgb(245, 158, 11)", `${width}: amber notice border`);
      assert.ok(found.size >= 17 && found.contrast >= 4.5, `${width}: ${found.size}px, contrast ${found.contrast}`);
      assert.ok(found.page <= 0, `${width}: the page is ${found.page}px too wide`);
      // Raise the price above the cost: the warning goes and the helper comes back.
      await waitFor(() => app.evaluate(`(() => { const f = ${FIELD_COST}; f.focus(); f.select(); return true; })()`), "the cost field");
      await app.type("3");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-cost-field] [data-cost-helper]") && !document.querySelector("[data-cost-price-warning]")`), `${width}: the helper is back`);
    }
  });
});

const COST_INPUT = `document.querySelector("[data-line-cost] input")`;

test("Stock arrived: the cost, the New selling price and the warning at 340 and 1280", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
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
