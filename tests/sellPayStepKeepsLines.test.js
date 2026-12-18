import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { deriveOnHand } from "../src/utils/derivedStock.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";

// rules_global.sell_items_first 7 and 8 (phone test 1, 12 Dec 2026): Items, Bread, Amount, 2.00, Done
// saved ₵2.00 Cash only and left Bread out. With items in the sale 15 is the pay step: the label reads
// Other amount, the hint says the typed amount is added on top, the button is Next · {total} and opens
// Review and pay with every line; Cash, MoMo, Owe and Split carry the whole cart. No line is ever dropped.

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

after(async () => {
  db.close();
  await db.delete();
});

let bread;
beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts, db.stockEvents].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  bread = await createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 20000 } });
});

async function open(width) {
  const app = await openPosApp(width ? { width } : undefined);
  after(() => app.restoreConsole());
  return app;
}

async function addBread(app) {
  assert.equal(app.route, "SellWithItems");
  await app.tap(/^B?Bread/);
  if (app.route === "HowManyItem") await app.tap(/^Add 1/);
  assert.equal(app.route, "SellWithItems");
}

const primary = (app, re) => [...walk(app.view.tree)]
  .filter((node) => (node.type === "button" || /Button$/.test(node.type?.name ?? "")) && re.test(textOf(node).trim()))
  .at(-1);

async function savedSales() {
  return (await db.transactions.toArray()).filter((record) => record.type === "sale" || record.type === "income");
}

async function breadOnHand() {
  const onHand = deriveOnHand({ productIds: [bread.id], stockEvents: await db.stockEvents.toArray(), transactions: await db.transactions.toArray() });
  return onHand.get(bread.id);
}

// The one saved sale: its lines (name, quantity, price), total and cash.
async function theSale() {
  const sales = await savedSales();
  assert.equal(sales.length, 1, "one sale saved");
  const [sale] = sales;
  const lines = JSON.parse(sale.items_json || "[]").map((line) => [line.name, line.quantityMilli / 1000, line.unitPricePesewas]);
  return { sale, lines };
}

// 15 as the pay step: Other amount label, the hint, the Items | Amount switch with Amount selected and the badge, Next · total.
function assertPayStep(app, totalPesewas, typed) {
  assert.equal(app.route, "Sell");
  const text = app.text();
  assert.match(text, /Other amount/);
  assert.doesNotMatch(text, /Customer pays/);
  assert.match(text, /1 item added\. Your typed amount is added on top\./);
  const radios = [...walk(app.view.tree)].filter((node) => node.props?.role === "radio");
  assert.equal(radios.find((node) => node.props["aria-checked"])?.props["aria-label"], "Sell by amount", "the switch shows, Amount selected");
  assert.ok(radios.some((node) => node.props["aria-label"] === "Items, 1 added"), "the Items segment names its count");
  assert.match(text, new RegExp(`Next · ${screenMoney(totalPesewas).replace(/[.$]/g, "\\$&")}`));
  assert.doesNotMatch(text, /(^|\s)Done(\s|$)/);
}

async function nextThenDone(app, totalPesewas) {
  await app.tap(new RegExp(`^Next · ${screenMoney(totalPesewas).replace(/[.$]/g, "\\$&")}`));
  assert.equal(app.route, "ReviewAndPay");
  await app.tap(/^Done/);
  // V2-4: the phone's cash sale ends on Sell with the strip (it was 30).
  app.expectSaleStrip("the cash sale");
}

// V2-4: after the phone's cash sale Sell itself is the next sale (it was New sale on 30): the items screen, empty.
async function nextSaleIsEmpty(app) {
  app.expectSaleStrip("the cash sale");
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(app.params.saleItems ?? [], []);
  assert.equal(app.params.keptDrafts, undefined);
}

test("the owner's path: Items, Bread, Amount, 2.00, Next · ₵7.00, Review, Done saves both lines", async () => {
  const app = await open();
  await app.toSell();
  await addBread(app);
  await app.tap("Sell by amount");
  assertPayStep(app, 500, false);
  await app.keys(["2"]);
  assertPayStep(app, 700, true);
  await app.tap(new RegExp(`^Next · ${screenMoney(700).replace(/[.$]/g, "\\$&")}`));
  assert.equal(app.route, "ReviewAndPay");
  assert.deepEqual(app.params.saleItems.map((line) => [line.name, line.unitPricePesewas]), [["Other amount", 200], ["Bread", 500]]);
  assert.equal(app.params.amountPesewas, 700);
  await app.tap(/^Done/);
  const { sale, lines } = await theSale();
  assert.deepEqual(lines, [["Other amount", 1, 200], ["Bread", 1, 500]]);
  assert.equal(sale.amountPesewas ?? sale.total_amount, 700);
  assert.equal(await breadOnHand(), 19000);
  await nextSaleIsEmpty(app);
});

test("Amount, Add items, Bread, Back to 15, type 2: the pay step, and Next saves both lines", async () => {
  const app = await open();
  await app.sellByAmount();
  await app.tap(/^(Sell with items|Items, \d+ added)$/);
  await addBread(app);
  await app.phoneBack(); // V2-2: 20 is the Sell tab's root with no on-screen Back; the phone's back returns to 15
  assertPayStep(app, 500, false);
  await app.keys(["2"]);
  await nextThenDone(app, 700);
  const { lines } = await theSale();
  assert.deepEqual(lines, [["Other amount", 1, 200], ["Bread", 1, 500]]);
  assert.equal(await breadOnHand(), 19000);
  await nextSaleIsEmpty(app);
});

test("Amount, 2, Items, Bread, Next, Done (unchanged): both lines", async () => {
  const app = await open();
  await app.sellByAmount();
  await app.keys(["2"]);
  await app.tap(/^(Sell with items|Items, \d+ added)$/);
  await addBread(app);
  await app.tap(/^Next/);
  assert.equal(app.route, "ReviewAndPay");
  await app.tap(/^Done/);
  const { sale, lines } = await theSale();
  assert.deepEqual(lines, [["Other amount", 1, 200], ["Bread", 1, 500]]);
  assert.equal(sale.amountPesewas ?? sale.total_amount, 700);
  assert.equal(await breadOnHand(), 19000);
  await nextSaleIsEmpty(app);
});

test("Items, Bread, Amount with nothing typed: Next · ₵5.00 saves Bread alone", async () => {
  const app = await open();
  await app.toSell();
  await addBread(app);
  await app.tap("Sell by amount");
  await nextThenDone(app, 500);
  const { lines } = await theSale();
  assert.deepEqual(lines, [["Bread", 1, 500]]);
  assert.equal(await breadOnHand(), 19000);
});

for (const [tile, route] of [["MoMo", "MoMoChoice"], ["Owe", "WhoOwesYou"], ["Split", "SplitPayment"]]) {
  test(`Items, Bread, Amount, 2, ${tile}: ${route} gets the whole cart (₵7.00, both lines)`, async () => {
    const app = await open();
    await app.toSell();
    await addBread(app);
    await app.tap("Sell by amount");
    await app.keys(["2"]);
    await app.tap(tile);
    assert.equal(app.route, route);
    assert.equal(app.params.amountPesewas, 700);
    assert.deepEqual(app.params.saleItems.map((line) => [line.name, line.unitPricePesewas]), [["Other amount", 200], ["Bread", 500]]);
    assert.equal((await savedSales()).length, 0, "nothing saved yet");
  });
}

test("wide: the combined screen's Other amount tile opens the pay step, and Next saves both lines", async () => {
  const app = await open(1280);
  // layout_v2 point 2: the app opens on Sell (D9 on the items route); the sidebar's Sell row would push the
  // keypad over it, so toSell taps nothing here.
  await app.toSell();
  assert.equal(app.route, "SellWithItems");
  await app.tap(/^B?Bread/);
  if (app.route === "HowManyItem") await app.tap(/^Add 1/);
  const tile = [...walk(app.view.tree)].find((node) => node.props?.["data-other-amount"] !== undefined);
  await tile.props.onClick();
  await app.settle();
  assertPayStep(app, 500, false);
  await app.keys(["2"]);
  assertPayStep(app, 700, true);
  const next = primary(app, /^Next · /);
  await next.props.onClick();
  await app.settle();
  // Wide D9: Review and pay is the combined screen, held on the items route, with every line.
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(app.params.saleItems.map((line) => [line.name, line.unitPricePesewas]), [["Other amount", 200], ["Bread", 500]]);
  await primary(app, /^Done/).props.onClick();
  await app.settle();
  assert.equal(app.route, "SaleRecorded");
  const { lines } = await theSale();
  assert.deepEqual(lines, [["Other amount", 1, 200], ["Bread", 1, 500]]);
  assert.equal(await breadOnHand(), 19000);
});

test("15 without items is unchanged: Customer pays, the switch, Done saves the typed amount", async () => {
  const app = await open();
  await app.sellByAmount();
  assert.match(app.text(), /Customer pays/);
  assert.equal([...walk(app.view.tree)].some((node) => node.props?.role === "radiogroup"), true);
  await app.keys(["3"]);
  await app.tap(/Done/);
  app.expectSaleStrip("the cash sale");
  const { sale, lines } = await theSale();
  assert.deepEqual(lines, []);
  assert.equal(sale.amountPesewas ?? sale.total_amount, 300);
  assert.equal(await breadOnHand(), 20000);
  await nextSaleIsEmpty(app);
});
