import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { walk } from "./helpers/renderJsx.js";
import { hasRole, THEME_COLOURS } from "./helpers/themeColours.js";

// rules_global.cost_price_check (decided 16 Dec 2026), the cases that need the full app: who sees the New selling
// price field, Save never blocked by the warning on Stock arrived (80), Edit item (40) and New item (41).
// The helper, the field, the one-transaction save and the line warning are in costPriceCheckLogic.test.js (test:fast).
const WARNING = "Selling price is not above the cost.";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));
let m;
let shopId;
let sugar;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  // Sugar 12.00, cost 9.00, counted.
  sugar = await m.products.createProduct({ name: "Sugar", price: "12", cost: "9" });
  await m.stock.setTrackStock(sugar.id, true);
});

const LINE = () => ({ stockLines: [{ productId: sugar.id, quantity: "2", cost: "13", price: "" }] });

test("field: owner with everything sees New selling price and the warning (control)", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "StockArrived", LINE());
  assert.equal(app.route, "StockArrived");
  assert.match(app.text(), /New selling price/);
  assert.match(app.text(), new RegExp(WARNING.replace(".", "\\.")));
});

test("field: a salesperson never gets the New selling price field", async () => {
  const app = await openAs(m, shopId, "salesperson");
  app.restoreConsole();
  await goTo(app, "StockArrived", LINE());
  assert.doesNotMatch(app.text(), /New selling price/);
});

test("field: a plan without edit_items has no New selling price field (the cost field stays)", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: allBut("edit_items"), limits: {}, planId: "basic" }, { replace: true });
  await app.settle();
  await goTo(app, "StockArrived", LINE());
  assert.equal(app.route, "StockArrived");
  assert.doesNotMatch(app.text(), /New selling price/);
  assert.match(app.text(), /Paid for one/);
});

test("field: a plan without set_costs has no New selling price field", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: allBut("set_costs"), limits: {}, planId: "basic" }, { replace: true });
  await app.settle();
  await goTo(app, "StockArrived", LINE());
  assert.doesNotMatch(app.text(), /New selling price/);
});

test("warning never disables Save on Stock arrived and goes when the price is above the cost", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "", price: "" }] });
  await app.type("Paid for one Sugar", "13");
  assert.match(app.text(), new RegExp(WARNING.replace(".", "\\.")));
  assert.equal(app.button(/^Save/).props.disabled, false);
  await app.type("New selling price Sugar", "20");
  assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
  assert.equal(app.button(/^Save/).props.disabled, false);
  await app.tap(/^Save/);
  const item = await m.db.products.get(sugar.id);
  assert.deepEqual([item.defaultPricePesewas, item.cost_price_pesewas], [2000, 1300]);
  app.unmount();
});

for (const [route, params, label] of [["EditItem", () => ({ itemId: sugar.id }), "Edit item (40)"], ["NewItem", () => undefined, "New item (41)"]]) {
  test(`${label}: the warning shows at cost equal or above the price, never blocks Save`, async () => {
    const app = await openAs(m, shopId, "owner");
    app.restoreConsole();
    await goTo(app, route, params());
    const save = () => app.button(/^Save/);
    await app.type("Selling price for one","8");
    await app.type("What you paid for one", "5");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    await app.type("What you paid for one", "8");
    assert.match(app.text(), /Selling price is not above the cost\./);
    assert.notEqual(save().props.disabled, true);
    await app.type("What you paid for one", "9");
    assert.match(app.text(), /Selling price is not above the cost\./);
    await app.type("Selling price for one","10");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    await app.type("What you paid for one", "");
    await app.type("Selling price for one","8");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    app.unmount();
  });

  test(`${label}: the warning REPLACES the helper line, one line under the field, Save works in every state`, async () => {
    const app = await openAs(m, shopId, "owner");
    app.restoreConsole();
    await goTo(app, route, params());
    const marked = (attr) => [...walk(app.view.tree)].filter((node) => node.props?.[attr] !== undefined);
    const costInput = () => [...walk(app.view.tree)].find((node) => node.type === "input" && /^What you paid for one/.test(node.props["aria-label"] ?? ""));
    // Exactly one line under the field; aria-describedby points at the line that is in the tree.
    const only = (kind, state) => {
      const [helper, warning] = [marked("data-cost-helper"), marked("data-cost-price-warning")];
      assert.deepEqual([helper.length, warning.length], kind === "helper" ? [1, 0] : [0, 1], `${state}: ${kind} only`);
      const shown = (kind === "helper" ? helper : warning)[0];
      assert.match(costInput().props["aria-describedby"], new RegExp(`(^| )${shown.props.id}( |$)`), `${state}: aria-describedby names the line shown`);
      assert.doesNotMatch(app.text(), kind === "helper" ? /Selling price is not above the cost/ : /Only you see this/, `${state}: the other line's words are gone`);
      assert.notEqual(app.button(/^Save/).props.disabled, true, `${state}: Save is enabled`);
    };
    await app.type("What you paid for one", "");
    await app.type("Selling price for one","8");
    only("helper", "no cost");
    await app.type("What you paid for one", "5");
    only("helper", "cost below the price");
    await app.type("What you paid for one", "8");
    only("warning", "cost equal to the price");
    await app.type("What you paid for one", "9");
    only("warning", "cost above the price");
    await app.type("Selling price for one","10");
    only("helper", "price raised above the cost");
    await app.type("What you paid for one", "11");
    only("warning", "cost above the raised price");
    await app.type("What you paid for one", "");
    only("helper", "cost cleared");
    app.unmount();
  });
}

test("the warning has the amber notice look on 80, 40 and 41: not red, 4.5:1, with the words", async () => {
  const { AMBER_NOTICE, AMBER_NOTICE_TEXT } = await import("../src/pos/softTile.js");
  const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  // The classes name the fixed amber colours; their values are read from styles.css.
  const text = THEME_COLOURS[`--color-${AMBER_NOTICE_TEXT.match(/text-([a-z-]+)/)[1]}`];
  const fill = THEME_COLOURS[`--color-${AMBER_NOTICE.match(/bg-([a-z-]+)/)[1]}`];
  for (const value of [text, fill]) assert.match(value, /^#[0-9A-F]{6}$/i);
  const [hi, lo] = [luminance(text), luminance(fill)].sort((a, b) => b - a);
  assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, "text on the amber fill is at least 4.5:1");
  const seen = [];
  for (const [route, params] of [["StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "13", price: "" }] }], ["EditItem", { itemId: sugar.id }], ["NewItem", undefined]]) {
    const app = await openAs(m, shopId, "owner");
    app.restoreConsole();
    await goTo(app, route, params);
    if (route !== "StockArrived") { await app.type("Selling price for one","8"); await app.type("What you paid for one", "9"); }
    const [warning] = [...walk(app.view.tree)].filter((node) => node.props?.["data-cost-price-warning"] !== undefined);
    assert.ok(warning, `${route}: the warning shows`);
    seen.push(warning.props.className.replace(/\bmt-\d+\b/, "").replace(/\s+/g, " ").trim()); // only the margin may differ
    assert.ok(hasRole(warning, "bg-status-amber-soft"), `${route}: the amber fill`);
    assert.doesNotMatch(warning.props.className, /rose|red|status-error/, `${route}: never red`);
    assert.match(app.text(), /Selling price is not above the cost\./, `${route}: the words carry the meaning`);
    app.unmount();
  }
  assert.equal(new Set(seen).size, 1, "the same class on all three screens");
});
