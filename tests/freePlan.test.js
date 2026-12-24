import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { thingToWire } from "../src/sync/wire.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// The Free plan (owner, 6 Dec 2026): everything the role allows except view_reports, view_profit,
// set_costs and the two looks (22 Dec); max_salespersons 1 and max_shops 1. Costs already saved stay stored, only hidden.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = {
  capabilities: ALL.filter((name) => !["view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look"].includes(name)),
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
const moneySlot = (app) => [...walk(app.tabBar())].some((node) => node.type === "button" && node.props["data-tab"] === "MyMoney");
const costField = (app) => [...walk(app.view.tree)].some((node) => node.props?.["data-cost-field"] !== undefined);
const COST_WORDS = [/What you paid for one/, /Cost not set/, /Paid for one/, /profit/i, /My money/];
const productRows = async () => (await m.db.outbox.toArray()).filter((row) => row.table === "products" && row.recordId === sugar.id);

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`Free, ${where}: no My money, no cost or profit anywhere in Items, Edit item, Stock arrived and Settings`, async () => {
    const app = await openOnPlan(FREE, { width });
    if (width) assert.equal(sideRows(app).includes("MyMoney"), false);
    else {
      await app.toHome();
      assert.equal(app.text().includes("My money"), false, "no My money button on Home");
      assert.equal(moneySlot(app), false, "no Money slot in the bar (layout_v2 point 10)");
      await app.openMenu();
      assert.equal(menuRows(app).some((text) => /My money/.test(text)), false);
      await app.phoneBack();
    }
    await goTo(app, "MyMoney");
    app.expectAtStart();
    await goTo(app, "MyItems");
    assert.match(app.text(), /Rice/);
    for (const route of [["MyItems"], ["EditItem", { itemId: sugar.id }], ["NewItem"], ["StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "" }] }], ["SettingsProfitTools"]]) {
      await goTo(app, ...route);
      for (const words of COST_WORDS) assert.doesNotMatch(app.text(), words, `${route[0]}: ${words}`);
      assert.equal(costField(app), false, `${route[0]}: no cost field`);
      // Stock arrived has no onNavigate of its own: Home first.
      if (route[0] === "StockArrived") await app.goHome();
    }
    assert.match(app.text(), /Salespersons must add items/);
    assert.match(app.text(), /Shop name/);
  });

  test(`pilot, ${where}: cost, profit and My money show as before`, async () => {
    const app = await openOnPlan(PILOT, { width });
    if (width) assert.equal(sideRows(app).includes("MyMoney"), true);
    else {
      // layout_v2 point 10 (V2-3b): My money is the Money slot, not a button on Home.
      assert.equal(moneySlot(app), true, "the Money slot is in the bar");
      await app.menuRow("My money");
      assert.equal(app.route, "MyMoney", "the Money slot opens My money");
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
  await app.type("Selling price for one", "6");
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

const snapshots = async (id) => JSON.parse((await m.db.transactions.get(id)).items_json).map((line) => line.cost_at_sale_pesewas);
const sugarLine = (quantityMilli = 1000) => [{ productId: sugar.id, name: "Sugar", quantityMilli, unit: "piece", unitPricePesewas: 500 }];

// The sale-line cost snapshot belongs to sell (capabilities-draft, Record kind mapping): taken on any
// plan when this phone holds a cost, so profit history is whole after an upgrade.
for (const plan of [FREE, PILOT]) {
  test(`${plan.planId}: every sale path carries the stored cost (Done, MoMo, Split, Owe, installment sale, add-on)`, async () => {
    await onPlan(plan);
    const done = await m.sales.recordCashSale({ amountPesewas: 500, saleItems: sugarLine() });
    const momo = await m.sales.recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 0, momoReceivedPesewas: 500, saleItems: sugarLine() });
    const split = await m.sales.recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 400, momoReceivedPesewas: 600, saleItems: sugarLine(2000) });
    for (const sale of [done, momo, split]) assert.deepEqual(await snapshots(sale.id), [300]);
    assert.deepEqual([done, momo, split].map((sale) => sale.payment_method), ["cash", "momo", "split"]);

    const owe = await m.debts.recordCreditSale({ amountPesewas: 500, name: "Kofi", saleItems: sugarLine() });
    await m.debts.recordCreditSale({ amountPesewas: 1000, name: "Ama", initialPaymentPesewas: 200, saleItems: sugarLine(2000) });
    const ama = (await m.db.customers.toArray()).find((customer) => customer.name === "Ama");
    await m.debts.recordCreditSale({ amountPesewas: 500, customerId: ama.id, name: "Ama", initialPaymentPesewas: 100, saleItems: sugarLine() });
    const credit = (await m.db.transactions.toArray()).filter((row) => row.paymentType === "credit");
    assert.deepEqual(credit.map((row) => row.type).sort(), ["installment_addon", "installment_sale", "sale"]);
    for (const row of credit) assert.deepEqual(await snapshots(row.id), [300], row.type);
    assert.ok(owe.transactionId ?? owe.id);
  });
}

test("Free: after a sale with a stored cost, no cost or profit text shows (phone and wide)", async () => {
  await onPlan(FREE);
  await m.sales.recordCashSale({ amountPesewas: 500, saleItems: sugarLine() });
  for (const width of [undefined, 1280]) {
    const app = await openOnPlan(FREE, { width });
    for (const route of ["MyItems", "TodaysTransactions"]) {
      await goTo(app, route);
      assert.equal(app.route, route);
      for (const words of COST_WORDS) assert.doesNotMatch(app.text(), words, `${route}: ${words}`);
      assert.doesNotMatch(app.text(), /3\.00/, `${route}: no cost amount`);
    }
    assert.match(app.text(), /5\.00/, "the sale is listed");
    // Today’s transactions has no onNavigate of its own: Home last.
    await app.goHome();
    for (const words of COST_WORDS) assert.doesNotMatch(app.text(), words, `Home: ${words}`);
  }
});

test("wide Settings: both owner plans have shop preferences", async () => {
  const shopRow = (app) => [...walk(app.view.tree)].filter((node) => node.type === "button").map(textOf).find((text) => /^Shop/.test(text));
  const free = await openOnPlan(FREE, { width: 1280 });
  await goTo(free, "SettingsProfitTools");
  assert.match(shopRow(free), /Name/);
  assert.match(shopRow(free), /preferences/);
  const pilot = await openOnPlan(PILOT, { width: 1280 });
  await goTo(pilot, "SettingsProfitTools");
  assert.match(shopRow(pilot), /Name and preferences/);
});

test("Free: a sale still works and is queued", async () => {
  await onPlan(FREE);
  await m.db.outbox.clear();
  const saleItems = [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }];
  const sale = await m.sales.recordCashSale({ amountPesewas: 500, saleItems });
  assert.equal((await m.db.transactions.get(sale.id)).total_amount, 500);
  assert.equal((await m.db.outbox.toArray()).some((row) => row.table === "transactions" && row.recordId === sale.id), true);
});
