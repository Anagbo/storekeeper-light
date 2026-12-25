import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { createProduct } from "../src/db/products.js";
import { INVOICE_COUNTER_KEY, RECEIPT_COUNTER_KEY, RECEIPT_IDENTITY_KEY, keepReceiptIdentity } from "../src/db/receiptNumber.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockArrived } from "../src/db/stock.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { eventToWire } from "../src/sync/wire.js";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import { saleLine } from "./helpers/builders.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

// Wiring 53 OLD DEBTS ONLY, REASON REQUIRED (25 Dec 2026): an Add debt is a debt from before. Through the real
// screens, for a new person and for + Add to debt: it lands on Owed with its reason, and leaves the stock of every
// item, the sales and the profit of today as they were; it takes no invoice number.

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

beforeEach(async () => {
  resetBrowserBack();
  await useTestShop();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.products, db.stockEvents, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await db.meta.bulkDelete([RECEIPT_COUNTER_KEY, INVOICE_COUNTER_KEY]);
  await appDb.meta.delete(RECEIPT_IDENTITY_KEY);
  await setPreference("posSetupCompleted", true);
  await keepReceiptIdentity([{ id: TEST_SHOP.shopId, name: "Test Shop", role: "owner", phoneLetter: "A", shopCode: "K7M2" }]);
});

async function open() {
  liveResults = new Map();
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

// Two counted items with costs; today: 2 Rice for cash, and Ama takes 1 Milk on credit (with an invoice number).
async function seedShop() {
  const item = async (name, units, unitCostPesewas) => {
    const made = await createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: made.id, quantityMilli: units * 1000, unitCostPesewas }] });
    return made;
  };
  const line = (made, units) => saleLine({ productId: made.id, name: made.name, unit: made.unit, quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true });
  const rice = await item("Rice", 10, 300);
  const milk = await item("Milk", 6, 400);
  await recordCashSale({ amountPesewas: 1000, saleItems: [line(rice, 2)], attemptId: "old-debts-cash" });
  const { saleTransaction } = await recordCreditSale({ name: "Ama", amountPesewas: 500, saleItems: [line(milk, 1)] });
  assert.equal(saleTransaction.invoice_no, "INV-K7M2-A-0001", "a credit sale here does take an invoice number");
}

async function figures() {
  const products = await db.products.toArray();
  const batches = await loadStockBatches({ productIds: null, withCost: true });
  const report = await loadMyMoneyReport({ period: "day" });
  return {
    onHand: Object.fromEntries(products.map(({ name, onHandMilli }) => [name, onHandMilli])),
    fromRecords: Object.fromEntries(products.map(({ id, name }) => [name, batches.get(id).onHandMilli])),
    stockEvents: await db.stockEvents.count(),
    sales: report.summary.sales,
    dailySales: report.dailySales.days,
    salesBySeller: report.salesBySeller,
    profit: report.summary.profit,
    itemProfit: report.itemProfit,
    estimatedProfit: report.estimatedProfit
  };
}

const input = (app, placeholder) => [...walk(app.view.tree)].find((node) => node.type === "input" && node.props?.placeholder === placeholder);
async function change(app, placeholder, value) {
  input(app, placeholder).props.onChange({ target: { value } });
  return app.settle();
}

const PEOPLE = [
  ["a new person", "Kofi", 2500, async (app) => {
    await app.tap(/New person/);
    await change(app, "For example: Ama", "Kofi");
    [...walk(app.view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await app.settle();
  }],
  ["a person who owes already", "Ama", 3000, async (app) => {
    await app.tap(/^AAma/);
    await app.tap(/^Next/);
  }]
];

for (const [who, name, owes, choose] of PEOPLE) {
  test(`Add debt for ${who}: on Owed with its reason; stock, today's sales and profit stay; no invoice number`, async () => {
    await seedShop();
    const before = await figures();
    assert.deepEqual(before.onHand, { Rice: 8000, Milk: 5000 });
    assert.equal(before.sales, 1500);
    const known = new Set((await db.transactions.toArray()).map(({ id }) => id));

    const app = await open();
    await app.tab("Owed");
    await app.tap(/Add debt/);
    await choose(app);
    assert.equal(app.route, "ManualDebtAmount");
    await app.keys(["2", "5"]);
    await change(app, "What for?", "Old fridge");
    await app.tap(/^Next/);
    assert.equal(app.route, "WhenWillTheyPay");
    await app.tap(/^Save · /);
    assert.equal(app.route, "ManualDebtSaved");

    assert.deepEqual(await figures(), before, "stock, sales and profit as before");

    const added = (await db.transactions.toArray()).filter(({ id }) => !known.has(id));
    assert.deepEqual(added.map(({ type }) => type), ["manual_debt"], "one record, not a sale");
    assert.equal("invoice_no" in added[0], false);
    assert.doesNotMatch(JSON.stringify(eventToWire("transactions", added[0])), /INV-|invoice_?no/i);
    assert.deepEqual((await db.meta.get(INVOICE_COUNTER_KEY)).counters, { "K7M2-A": 1 }, "no number used");

    const debts = (await db.debts.toArray()).filter(({ customerId }) => customerId === added[0].customerId);
    assert.deepEqual(debts.map(({ amountPesewas, status }) => [amountPesewas, status]), [[owes, "unpaid"]]);
    const again = await open();
    await again.tab("Owed");
    await again.tap(new RegExp(`^${name}`));
    assert.match(again.text(), new RegExp(`₵${owes / 100}\\.00`), "what they owe now");
    assert.match(again.text(), /Old fridge/, "the reason on the person's page");
  });
}
