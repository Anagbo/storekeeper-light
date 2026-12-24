import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The Free plan in real Edge at 360 and 1280: Items has no Cost not set, Edit item has no cost field and
// no empty space where it was (Price to the next field is the same step as Name to Price), Settings has
// no profit switch, and nothing scrolls sideways.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = ALL.filter((name) => !["view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look"].includes(name));

const SEEDS = {
  free: `const shopId = await openFreshShop();
  await createProduct({ name: "Bread", pricePesewas: 500, costPricePesewas: 300 });
  await createProduct({ name: "Sugar", pricePesewas: 800 });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(FREE)}, limits: { max_salespersons: 1, max_shops: 1 }, planId: "free" }, { replace: true });`
};

const MAIN_TEXT = `document.querySelector("main")?.innerText || ""`;

// The form's fields in order (Name, Price, then the stock part): the vertical step between each.
const FORM_STEPS = `(() => {
  const form = document.querySelector("[data-items-pane]") || document.querySelector("main form");
  const price = [...form.querySelectorAll("label")].find((label) => /^Selling price for one/.test(label.innerText.trim()));
  const name = price.previousElementSibling;
  const next = price.nextElementSibling;
  const box = (el) => el.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    cost: !!document.querySelector("[data-cost-field]"),
    nameToPrice: box(price).top - box(name).bottom,
    priceToNext: next ? box(next).top - box(price).bottom : null,
    nextHeight: next ? box(next).height : null
  };
})()`;

const VISITS = [
  { width: 360, height: 760, items: ["tab:Items"], settings: ["menu:open", "^Settings"] },
  { width: 1280, height: 800, items: ["tab:Items"], settings: ["^Settings$"] }
];

test("Free plan in Edge at 360 and 1280: no cost or profit, no gap where the cost field was", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const visit of VISITS) {
      const at = `${visit.width}px`;
      await app.open("free", visit.width, visit.height);
      await app.steps(visit.items);
      await waitFor(async () => /Sugar/.test(await app.evaluate(MAIN_TEXT)), `${at}: the Items list`);
      assert.doesNotMatch(await app.evaluate(MAIN_TEXT), /Cost not set|paid/i, `${at}: no cost on the list`);

      await app.click("^Bread");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("label")].some((label) => /^Selling price for one/.test(label.innerText.trim()))`), `${at}: Edit item`);
      await sleep(300);
      const form = await app.evaluate(FORM_STEPS);
      assert.equal(form.cost, false, `${at}: no cost field`);
      assert.doesNotMatch(await app.evaluate(MAIN_TEXT), /What you paid|profit/i, `${at}: no cost words`);
      assert.ok(form.priceToNext !== null && form.nextHeight > 0, `${at}: a field follows Price`);
      assert.ok(Math.abs(form.priceToNext - form.nameToPrice) <= 1, `${at}: no gap where the cost was (${form.priceToNext} vs ${form.nameToPrice})`);
      assert.ok(form.scrollWidth <= form.innerWidth, `${at}: no sideways scroll`);

      await app.open("free", visit.width, visit.height);
      await app.steps(visit.settings);
      await waitFor(async () => /Shop name/.test(await app.evaluate(MAIN_TEXT)), `${at}: Settings`);
      assert.doesNotMatch(await app.evaluate(MAIN_TEXT), /profit/i, `${at}: no profit switch`);
      // Preferences stays for the Free owner with only Salespersons must add items (decided 11 Dec 2026).
      // The row is drawn once the setting and the items are read.
      await waitFor(() => app.evaluate(`!!document.getElementById("settings-require-items")`), `${at}: Salespersons must add items`);
      assert.equal(await app.evaluate(`!!document.getElementById("settings-require-items") && !document.getElementById("settings-profit")`), true, `${at}: Preferences holds only Salespersons must add items`);
    }
  });
});
