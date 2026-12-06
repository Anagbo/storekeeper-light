import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { thingToWire } from "../src/sync/wire.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// The Free plan (owner, 6 Dec 2026): everything the role allows except view_reports, view_profit and
// set_costs; max_salespersons 1 and max_shops 1. Costs already saved stay stored, only hidden.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = {
  capabilities: ALL.filter((name) => !["view_reports", "view_profit", "set_costs"].includes(name)),
  limits: { max_salespersons: 1, max_shops: 1 },
  planId: "free"
};
const PILOT = { capabilities: ALL, limits: {}, planId: "pilot" };

let m;
let shopId;
let sugar;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  // Made while the shop was on the pilot plan: a cost of 3.00 and stock counted.
  sugar = await m.products.createProduct({ name: "Sugar", price: "5", cost: "3" });
  await m.stock.setTrackStock(sugar.id, true);
  await m.products.createProduct({ name: "Rice", price: "8" });
});

const onPlan = (plan) => m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", ...plan }, { replace: true });

async function openOnPlan(plan, options) {
  const app = await openAs(m, shopId, "owner", options);
  app.restoreConsole();
  await onPlan(plan);
  await app.settle();
  return app;
}

const menuRows = (app) => [...walk(app.drawer())].filter((node) => node.type === "button" && !node.props["aria-label"]).map(textOf);
const sideRows = (app) => [...walk(app.sideNav())].filter((node) => node.type === "button" && node.props["data-side-row"]).map((node) => node.props["data-side-row"]);
const costField = (app) => [...walk(app.view.tree)].some((node) => node.props?.["data-cost-field"] !== undefined);
const COST_WORDS = [/What you paid for one/, /Cost not set/, /Paid for one/, /profit/i, /My money/];
const productRows = async () => (await m.db.outbox.toArray()).filter((row) => row.table === "products" && row.recordId === sugar.id);

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`Free, ${where}: no My money, no cost or profit anywhere in Items, Edit item, Stock arrived and Settings`, async () => {
    const app = await openOnPlan(FREE, { width });
    if (width) assert.equal(sideRows(app).includes("MyMoney"), false);
    else {
      await app.tap("Open menu");
      assert.equal(menuRows(app).some((text) => /My money/.test(text)), false);
    }
    await goTo(app, "MyMoney");
    assert.equal(app.route, "Home");
    await goTo(app, "MyItems");
    assert.match(app.text(), /Rice/);
    for (const route of [["MyItems"], ["EditItem", { itemId: sugar.id }], ["NewItem"], ["StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "" }] }], ["SettingsProfitTools"]]) {
      await goTo(app, ...route);
      for (const words of COST_WORDS) assert.doesNotMatch(app.text(), words, `${route[0]}: ${words}`);
      assert.equal(costField(app), false, `${route[0]}: no cost field`);
      // Stock arrived has no onNavigate of its own: Home first.
      if (route[0] === "StockArrived") await app.goHome();
    }
    // Settings keeps its other rows (no empty Preferences group).
    assert.equal([...walk(app.view.tree)].some((node) => /preferences/.test(node.props?.id ?? "")), false);
    assert.match(app.text(), /Shop name/);
  });

  test(`pilot, ${where}: cost, profit and My money show as before`, async () => {
    const app = await openOnPlan(PILOT, { width });
    if (width) assert.equal(sideRows(app).includes("MyMoney"), true);
    else {
      await app.tap("Open menu");
      assert.equal(menuRows(app).some((text) => /My money/.test(text)), true);
    }
    await goTo(app, "MyItems");
    assert.match(app.text(), /Cost not set/, "Rice has no cost");
    await goTo(app, "EditItem", { itemId: sugar.id });
    assert.equal(costField(app), true);
    assert.match(app.text(), /What you paid for one/);
    await goTo(app, "StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "" }] });
    assert.match(app.text(), /Paid for one/);
    await app.goHome();
    await goTo(app, "SettingsProfitTools");
    assert.match(app.text(), /Show estimated profit/);
    await goTo(app, "MyMoney");
    assert.equal(app.route, "MyMoney");
  });
}

test("Free: editing an item that has a cost keeps the cost; the cost is not queued", async () => {
  const app = await openOnPlan(FREE);
  await m.db.outbox.clear();
  await goTo(app, "EditItem", { itemId: sugar.id });
  await app.type("Price", "6");
  await [...walk(app.view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await app.settle();
  const saved = await m.db.products.get(sugar.id);
  assert.equal(saved.defaultPricePesewas, 600);
  assert.equal(saved.cost_price_pesewas, 300, "the stored cost is unchanged");
  const rows = await productRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fields.includes("cost_price_pesewas"), false);
  const wire = thingToWire("products", saved, rows[0].fields);
  assert.equal(wire.some((change) => "cost_price_pesewas" in change.changes), false, "no cost on the wire");
  assert.equal(wire.some((change) => change.changes.defaultPricePesewas === 600), true);
});

test("Free: name, unit, low-stock and Set price saves keep the cost; a typed-in cost never reaches the save", async () => {
  await onPlan(FREE);
  await m.db.outbox.clear();
  await m.products.updateProduct(sugar.id, { name: "Sugar cubes", price: "5", stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000 } });
  await m.products.updateProduct(sugar.id, { name: "Sugar cubes", pricePesewas: 700 });
  const saved = await m.db.products.get(sugar.id);
  assert.equal(saved.cost_price_pesewas, 300);
  for (const row of await productRows()) assert.equal(row.fields.includes("cost_price_pesewas"), false);
});

test("Free: a stock arrival is saved without a cost, also with a cost left in the draft", async () => {
  const app = await openOnPlan(FREE);
  await m.db.outbox.clear();
  await goTo(app, "StockArrived", { stockLines: [{ productId: sugar.id, quantity: "4", cost: "9" }] });
  await app.tap(/^Save/);
  const events = await m.db.stockEvents.toArray();
  const arrived = events.find((event) => event.kind === "in");
  assert.ok(arrived, "the arrival is saved");
  assert.equal(arrived.signedQuantityMilli, 4000);
  assert.equal("unitCostPesewas" in arrived, false);
  assert.equal((await m.db.products.get(sugar.id)).cost_price_pesewas, 300, "the item's cost stays");
  assert.equal((await productRows()).some((row) => row.fields.includes("cost_price_pesewas")), false);
});

test("Free: a sale still works and is queued", async () => {
  await onPlan(FREE);
  await m.db.outbox.clear();
  const saleItems = [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }];
  const sale = await m.sales.recordCashSale({ amountPesewas: 500, saleItems });
  assert.equal((await m.db.transactions.get(sale.id)).total_amount, 500);
  assert.equal((await m.db.outbox.toArray()).some((row) => row.table === "transactions" && row.recordId === sale.id), true);
});
