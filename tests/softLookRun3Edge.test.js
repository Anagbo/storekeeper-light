import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import {
  HEAVY_BORDERS, assertHairline, assertNoHeavyBorders, assertSecondaryTint, assertSelectedLook, lookOf, looksOf
} from "./helpers/softLook.js";

// Run 3 of the soft look (rules_global.visual_system points 2, 4, 13, 14 and 15), real Edge at 340 and 360: the
// inline outlines screen by screen. On each screen no element has a dark 2px border at rest (red danger, amber
// warnings and selected controls keep theirs); buttons, chips and tappable rows are the tint, cards and rows the
// 1px #E2E8F0 hairline. The few kept exceptions are named in each test.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360];
const stock = (count, unit = "piece", low = 5000) => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: ${low}, countedQuantityMilli: ${count} }`;
const SEED = `
  await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000)} });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: ${stock(3000)} });
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: ${stock(0)} });
  await createProduct({ name: "Soap", pricePesewas: 400 });
  await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }] });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700 });`;
const SEEDS = { shop: SEED };

// The starter row's tick box keeps its 3px slate border: it is the unticked mark of a checkbox, not an outline.
const TICK_BOX = (hit) => "data-tick-box" in hit.data;
const heavy = (app) => app.evaluate(HEAVY_BORDERS());
const visible = (re) => `!![...document.querySelectorAll("button, h1, h2, label, p")].find((el) => el.offsetParent && ${re}.test(el.textContent.replace(/\\s+/g, " ").trim()))`;

test("group 1, Items: rows, Edit item, Delete item, the starter list, Stock arrived and Count stock have no 2px dark outline at rest; rows and panels are the hairline, chips, rows and keys the tint (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      // 39 Items.
      await app.open("shop", width, 800);
      await app.steps(["^Open menu$|^Menu$", "^Items"]);
      await waitFor(() => app.evaluate(visible("/^Bread/")), "the item rows");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("Items"));
      const rows = await app.evaluate(looksOf("main button:has(> span > strong)"));
      assert.ok(rows.length >= 4, at("the item rows"));
      for (const row of rows) {
        assertHairline(row, at(`Items row ${row.text}`));
        assert.ok(row.height >= 60, at(`Items row keeps 60px (${row.height})`));
      }
      // 40 Edit item, then 42 Delete item.
      await app.click("^Bread");
      await waitFor(() => app.evaluate(visible("/^Delete item$/")), "Edit item");
      assertNoHeavyBorders(await heavy(app), at("Edit item"));
      await app.click("^Delete item$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-delete-item-block]")`), "Delete item");
      assertNoHeavyBorders(await heavy(app), at("Delete item"));
      assertHairline(await app.evaluate(lookOf("[data-delete-item-block]")), at("the Delete item block"));
      // 36 Add from starter list: category chips and the rows.
      await app.open("shop", width, 800);
      await app.steps(["^Open menu$|^Menu$", "^Items", "Add from starter list"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=group] button[aria-pressed]")`), "the starter chips");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("starter list"), TICK_BOX);
      const chips = await app.evaluate(looksOf("[role=group] > button[aria-pressed]"));
      const chosen = await app.evaluate(`[...document.querySelectorAll("[role=group] > button[aria-pressed]")].map((b) => ({ pressed: b.getAttribute("aria-pressed") === "true", tick: Boolean(b.querySelector("[data-chip-tick]")) }))`);
      chips.forEach((chip, index) => {
        if (chosen[index].pressed) {
          assertSelectedLook(chip, at(`starter chip ${chip.text} chosen`));
          assert.notEqual(chip.bg, "rgb(6, 78, 59)", at(`starter chip ${chip.text}: never the filled dark green`));
          assert.equal(chosen[index].tick, true, at(`starter chip ${chip.text}: the tick`));
        } else {
          assertSecondaryTint(chip, at(`starter chip ${chip.text}`));
        }
        assert.ok(chip.height >= 44, at(`starter chip ${chip.text} keeps 44px`));
      });
      assert.ok(chosen.some((chip) => chip.pressed), at("one starter chip is chosen"));
      const starterRows = await app.evaluate(looksOf("main button[aria-pressed]:has([data-tick-box])"));
      assert.ok(starterRows.length >= 1, at("the starter rows"));
      for (const row of starterRows.slice(0, 5)) assertSecondaryTint(row, at(`starter row ${row.text}`));
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("starter list: nothing overflows"));
      // 80 Stock arrived with one line: the lines panel and the − + keys.
      await app.open("shop", width, 900);
      await app.steps(["^Open menu$|^Menu$", "^Items", "^Stock arrived$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "the tiles");
      await app.click("^Bread, ");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-arrived-on]")`), "the line");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("Stock arrived"));
      const keys = await app.evaluate(looksOf("main section button[aria-label]"));
      const more = keys.find((key) => /^More/i.test(key.text) || key.text === "+");
      assert.ok(keys.length >= 3, at("the − + and remove keys"));
      assertSecondaryTint(more ?? keys[1], at("the + key"));
      for (const key of keys) assert.ok(key.height >= 48, at(`${key.text} keeps 48px`));
      assertHairline(await app.evaluate(lookOf("main section:has(button[aria-label])")), at("the Stock arrived lines panel"));
      // 81 Count stock.
      await app.open("shop", width, 800);
      await app.steps(["^Open menu$|^Menu$", "^Items", "^Count stock$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-count-row]")`), "the count rows");
      assertNoHeavyBorders(await heavy(app), at("Count stock"));
      for (const row of await app.evaluate(looksOf("[data-count-row]"))) assertHairline(row, at(`count row ${row.text.slice(0, 12)}`));
    }
  });
});
