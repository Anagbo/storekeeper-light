import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { setPreference } from "../src/db/preferences.js";
import { createProduct, removeProduct, updateProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { recordStockAdjust, recordStockArrived, recordStockCount, reverseStockEvent, setTrackStock } from "../src/db/stock.js";
import { canSeeBatchCosts, loadStockBatches } from "../src/db/stockBatches.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { applyPullPage } from "../src/sync/pull.js";
import { eventToWire } from "../src/sync/wire.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// rules_global.batch_engine points 8, 9 and 13: the loader reads once for many items, takes the costs away
// when the person may not see them, and writes nothing. Records are made by the app's own saves.
const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures", "stockEvents"];
const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const milli = (units) => Math.round(units * 1000);

beforeEach(async () => {
  await useTestShop();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
});
afterEach(() => resetAuthMemory());
after(async () => {
  await closeShop();
  db.close();
  await db.delete();
});

const item = (name, { unit = "piece", cost } = {}) =>
  createProduct({ name, pricePesewas: 500, ...(cost !== undefined && { costPricePesewas: cost }), stock: { trackStock: true, unit, countedQuantityMilli: null } });

const deliver = async (day, product, units, unitCostPesewas = null, arrivedAt = null) =>
  (await recordStockArrived({ lines: [{ productId: product.id, quantityMilli: milli(units), unitCostPesewas }], now: at(day), arrivedAt }))[0];

let attempts = 0;
async function sell(day, ...lines) {
  const saleItems = lines.map(([product, units]) =>
    saleLine({ productId: product.id, name: product.name, unit: product.unit, quantityMilli: milli(units), unitPricePesewas: 500 }, { saved: true }));
  const amountPesewas = saleItems.reduce((total, line) => total + line.total_amount, 0);
  attempts += 1;
  return recordCashSale({ amountPesewas, saleItems, attemptId: `batches-loader-${attempts}`, now: at(day) });
}

const undo = async (day) => {
  const sale = (await db.transactions.toArray()).find(({ type, createdAt }) => type === "sale" && createdAt === at(day));
  await undoCashSale(sale.id, { from: "strip", now: at(day) + 1_000 });
};

function has(actual, expected, label) {
  assert.ok(actual, `${label} exists`);
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]])), expected, label);
}

// Four counted items (one removed, one never delivered), one that is not counted any more, sales that share
// lines, an undone sale, a reversed delivery, a late delivery and a loss.
async function seedShop() {
  const rice = await item("Rice");
  const sugar = await item("Sugar", { unit: "kg" });
  const milk = await item("Milk");
  const soap = await item("Soap", { cost: 200 });
  const beans = await item("Beans");
  await deliver(1, rice, 10, 300);
  await deliver(1, sugar, 5, 250);
  await deliver(1, milk, 6, 400);
  await deliver(1, beans, 9, 100);
  await deliver(2, rice, 10, 350);
  const wrong = await deliver(3, sugar, 50, 260);
  await reverseStockEvent({ stockEventId: wrong.id, now: at(3, 11) });
  await sell(4, [rice, 7], [sugar, 1.5], [rice, 2], [beans, 1]);
  await sell(5, [milk, 2], [soap, 3]);
  await sell(6, [rice, 8], [milk, 1]);
  await undo(6);
  await deliver(7, milk, 4, 420, at(2, 0));
  await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -2_000, reason: "damaged", now: at(8) });
  await recordStockCount({ productId: sugar.id, countedQuantityMilli: 4_000, now: at(8) });
  await sell(9, [rice, 3], [sugar, 6]);
  await setTrackStock(beans.id, false);
  await removeProduct(milk.id, { now: at(10) });
  return { rice, sugar, milk, soap, beans, counted: [rice, sugar, milk, soap].map(({ id }) => id) };
}

const load = (productIds, withCost = true) => loadStockBatches({ productIds, withCost });

// How many transaction records `run` reads from the database.
async function transactionsRead(run) {
  let reads = 0;
  const count = (record) => {
    reads += 1;
    return record;
  };
  db.transactions.hook("reading", count);
  try {
    await run();
  } finally {
    db.transactions.hook("reading").unsubscribe(count);
  }
  return reads;
}

test("many items in one pass: the same as each item alone, and the sales are read once", async () => {
  const { counted } = await seedShop();
  const all = await load(null);
  assert.deepEqual([...all.keys()].sort(), [...counted].sort(), "every counted item");
  assert.deepEqual([...(await load(counted)).keys()], counted, "in the order asked");
  for (const id of counted) {
    const alone = await load([id]);
    assert.deepEqual([...alone.keys()], [id]);
    assert.deepEqual(alone.get(id), all.get(id));
  }

  // Each record once, and the reversals once more: they are read first.
  const records = await db.transactions.count();
  const reversals = await db.transactions.where("type").equals("income_reversal").count();
  assert.equal(reversals, 1);
  assert.equal(await transactionsRead(() => load(null)), records + reversals, "all items");
  assert.equal(await transactionsRead(() => load([counted[0]])), records + reversals, "one item");
});

// Every record the loader reads, table by table.
async function recordsRead(run) {
  const tables = ["products", "stockEvents", "transactions"];
  const reads = {};
  const hooks = tables.map((name) => {
    reads[name] = 0;
    const count = (record) => {
      reads[name] += 1;
      return record;
    };
    db.table(name).hook("reading", count);
    return [name, count];
  });
  try {
    await run();
  } finally {
    for (const [name, count] of hooks) db.table(name).hook("reading").unsubscribe(count);
  }
  return reads;
}

test("the run-out figures cost no read: each product, stock event and sale once, and the reversals once more", async () => {
  await seedShop();
  const products = await db.products.toArray();
  const counted = new Set(products.filter((product) => product.trackStock === true).map(({ id }) => id));
  const events = (await db.stockEvents.toArray()).filter(({ productId }) => counted.has(productId)).length;
  const sales = await db.transactions.count();
  const reversals = await db.transactions.where("type").equals("income_reversal").count();
  assert.deepEqual(await recordsRead(() => load(null)), { products: products.length, stockEvents: events, transactions: sales + reversals });
});

test("each item says what it sold in the last 30 days, on how many days, and how long its history is", async () => {
  const { rice, sugar, soap } = await seedShop();
  const all = await loadStockBatches({ withCost: false, now: at(20) });
  const figures = (id) => {
    const { windowSoldMilli, sellingDays, historyDays } = all.get(id);
    return { windowSoldMilli, sellingDays, historyDays };
  };
  // Rice: 7 and 2 on day 4, 3 on day 9; the 8 of day 6 were undone. First delivery on day 1.
  assert.deepEqual(figures(rice.id), { windowSoldMilli: 12_000, sellingDays: 2, historyDays: 19 });
  assert.deepEqual(figures(sugar.id), { windowSoldMilli: 7_500, sellingDays: 2, historyDays: 19 });
  // Soap: sold on day 5 with no stock event at all.
  assert.deepEqual(figures(soap.id), { windowSoldMilli: 0, sellingDays: 0, historyDays: null });
});

test("lastSaleAt: the item's latest sale that was not undone, from the same one read of the sales", async () => {
  const { rice, sugar, milk, soap } = await seedShop();
  const unsold = await item("Salt");
  let all;
  const reads = await transactionsRead(async () => { all = await load(null, false); });
  assert.equal(reads, await db.transactions.count() + 1, "each record once, and the one reversal once more");
  // Milk was last sold on day 6, undone; before that on day 5. Soap was sold before it had any stock.
  assert.deepEqual([rice, sugar, milk, soap, unsold].map(({ id }) => all.get(id).lastSaleAt), [at(9), at(9), at(5), at(5), null]);
});

test("on hand is the one the app shows, for every item", async () => {
  await seedShop();
  for (const [id, { onHandMilli }] of await load(null)) {
    assert.equal(onHandMilli, (await db.products.get(id)).onHandMilli, (await db.products.get(id)).name);
  }
});

const COST_FIELDS = ["unitCostPesewas", "costOfSoldPesewas", "profitPesewas", "lossCostPesewas"];

test("without costs: no cost and no profit, the same quantities, dates and sales", async () => {
  const { counted, soap } = await seedShop();
  const withCost = await load(null);
  const without = await load(null, false);
  assert.deepEqual(await loadStockBatches({}), without, "no costs unless they are asked for");
  // The phone does hold costs, on deliveries and on sales that no batch gave.
  assert.ok(withCost.get(counted[0]).batches.every((batch) => batch.profitPesewas !== null));
  assert.equal(withCost.get(soap.id).before.costPesewas, 600);

  for (const [id, result] of without) {
    const expected = structuredClone(withCost.get(id));
    expected.costedSoldMilli = 0;
    expected.profitPesewas = null;
    for (const batch of expected.batches) for (const field of COST_FIELDS) batch[field] = null;
    for (const group of [expected.unassigned, expected.before]) {
      // Nothing sold there costs 0 (the engine's empty group); anything sold has an unknown cost.
      if (group.soldMilli > 0) group.costPesewas = group.profitPesewas = null;
    }
    assert.deepEqual(result, expected);
  }
  assert.equal(without.get(soap.id).before.costPesewas, null);
});

test("the same result after a backup and restore", async () => {
  const { counted } = await seedShop();
  const before = await load(counted);
  const backup = await buildBackup();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
  assert.equal((await load(null)).size, 0);
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  assert.deepEqual(await load(counted), before);
});

test("the same result after a pull, the newest records first", async () => {
  const { counted } = await seedShop();
  const before = await load(counted);
  const events = [];
  for (const table of ["stockEvents", "transactions"]) {
    for (const record of await db.table(table).toArray()) events.push(eventToWire(table, record));
  }
  events.sort((left, right) => right.createdAt - left.createdAt);
  await Promise.all([db.stockEvents.clear(), db.transactions.clear()]);
  const half = Math.floor(events.length / 2);
  for (const [page, cursor] of [[events.slice(0, half), half], [events.slice(half), events.length]]) {
    const numbered = page.map((event) => ({ ...event, seq: events.indexOf(event) + 1 }));
    assert.equal(await applyPullPage(db, { events: numbered, things: [], cursor }, at(20)), page.length);
  }
  assert.deepEqual(await load(counted), before);
});

test("nothing is written to any table", async () => {
  await seedShop();
  const snapshot = async () => Object.fromEntries(await Promise.all(db.tables.map(async (table) => [table.name, await table.toArray()])));
  const before = await snapshot();
  const writes = [];
  const hooks = db.tables.flatMap((table) => ["creating", "updating", "deleting"].map((event) => {
    const note = () => { writes.push(`${table.name} ${event}`); };
    table.hook(event, note);
    return () => table.hook(event).unsubscribe(note);
  }));
  try {
    await load(null);
    await load(null, false);
  } finally {
    hooks.forEach((stop) => stop());
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(await snapshot(), before);
});

test("a removed item keeps its batches", async () => {
  const { milk } = await seedShop();
  assert.ok((await db.products.get(milk.id)).deletedAt);
  const result = (await load([milk.id])).get(milk.id);
  // 6 and then 4 that arrived before the sale of 2; the sale of 1 was undone.
  has(result, { soldMilli: 2_000, leftMilli: 8_000, onHandMilli: 8_000 }, "milk");
  assert.deepEqual(result.batches.map((batch) => [batch.quantityMilli, batch.soldMilli]), [[6_000, 2_000], [4_000, 0]]);
});

test("an item with counting off, an unknown id and no id at all are skipped", async () => {
  const { beans, rice } = await seedShop();
  assert.equal((await load(null)).has(beans.id), false);
  assert.deepEqual([...(await load([beans.id, productIdFor(999), undefined, rice.id, rice.id])).keys()], [rice.id]);
  assert.equal((await load([beans.id])).size, 0);
  assert.equal((await load([])).size, 0, "an empty list is not every item");
  await setTrackStock(beans.id, true);
  has((await load([beans.id])).get(beans.id), { soldMilli: 1_000, leftMilli: 8_000 }, "counted again");
});

test("an undone sale and a reversed delivery are left out", async () => {
  const { rice, sugar } = await seedShop();
  const result = await load([rice.id, sugar.id]);
  // Rice: 7 + 2 + 3 sold; the 8 of the undone sale are not there.
  assert.equal(result.get(rice.id).soldMilli, 12_000);
  // Sugar: the reversed 50 is neither a batch nor a loss; the count found 0.5.
  assert.deepEqual(result.get(sugar.id).batches.map((batch) => [batch.source, batch.quantityMilli]), [["delivery", 5_000], ["found", 500]]);
  assert.equal(result.get(sugar.id).lostMilli, 0);
});

// Three worked examples of tests/stockBatches.test.js, through the database.

test("example 1: a sale across two batches", async () => {
  const bread = await item("Bread");
  await deliver(1, bread, 10, 300);
  await deliver(2, bread, 10, 350);
  await sell(3, [bread, 7]);
  await sell(5, [bread, 5]);
  const result = (await load(null)).get(bread.id);
  has(result.batches[0], {
    soldMilli: 10_000, salesPesewas: 5_000, costOfSoldPesewas: 3_000, profitPesewas: 2_000, leftMilli: 0, soldOutBy: "sale", soldOutAt: at(5),
    daysToSellOut: 4, daysSelling: 2
  }, "A");
  has(result.batches[1], { soldMilli: 2_000, salesPesewas: 1_000, costOfSoldPesewas: 700, profitPesewas: 300, leftMilli: 8_000 }, "B");
  has(result, { onHandMilli: 8_000, costedSoldMilli: 12_000, profitPesewas: 2_300, unitChanged: false }, "item");
});

test("examples 3 and 4: sold more than recorded, then a delivery covers it", async () => {
  const bread = await item("Bread");
  await deliver(1, bread, 5, 300);
  await sell(2, [bread, 8]);
  let result = (await load(null)).get(bread.id);
  has(result.batches[0], { soldMilli: 5_000, salesPesewas: 2_500, profitPesewas: 1_000 }, "A");
  assert.deepEqual(result.unassigned, { soldMilli: 3_000, outstandingMilli: 3_000, salesPesewas: 1_500, costPesewas: 900, profitPesewas: 600 });
  assert.equal(result.onHandMilli, -3_000);
  await deliver(4, bread, 10, 320);
  result = (await load(null)).get(bread.id);
  has(result.batches[1], {
    soldMilli: 3_000, salesPesewas: 1_500, costOfSoldPesewas: 960, profitPesewas: 540, leftMilli: 7_000, soldBeforeArrivalMilli: 3_000
  }, "B");
  has(result, { onHandMilli: 7_000 }, "item");
  assert.equal(result.unassigned.soldMilli, 0);
});

test("example 9: a delivery recorded late", async () => {
  const bread = await item("Bread");
  const a = await deliver(1, bread, 10, 300);
  const c = await deliver(5, bread, 10, 350);
  await sell(6, [bread, 8]);
  await sell(7, [bread, 6]);
  const late = await deliver(8, bread, 10, 320, at(3, 0));
  const result = (await load(null)).get(bread.id);
  assert.deepEqual(result.batches.map((batch) => batch.id), [a.id, late.id, c.id]);
  has(result.batches[1], { arrivedAt: at(3, 0), recordedAt: at(8), soldMilli: 4_000, profitPesewas: 720, leftMilli: 6_000 }, "L");
  has(result.batches[2], { soldMilli: 0, leftMilli: 10_000 }, "C");
  assert.equal(result.onHandMilli, 16_000);
});

test("the unit of the item now is compared with the unit on its sales", async () => {
  const rice = await item("Rice", { unit: "bag" });
  await deliver(1, rice, 10, 300);
  await sell(2, [rice, 2]);
  assert.equal((await load([rice.id])).get(rice.id).unitChanged, false);
  await updateProduct(rice.id, { name: "Rice", pricePesewas: 500, stock: { trackStock: true, unit: "kg", countedQuantityMilli: null } });
  has((await load([rice.id])).get(rice.id), { unit: "kg", unitChanged: true }, "rice");
});

// Last: it opens a shop, so `db` is another database from here on.
test("canSeeBatchCosts: needs view_profit and the Settings switch on", async () => {
  await closeShop();
  await setApiUrl("http://sync.test");
  const shopId = (await startShops()).id;
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  const signInAs = async (role) => {
    setAuthFetch(async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds: [shopId] })
    }));
    await login({ phone: "0244123456", pin: "482913" });
  };
  assert.equal(await canSeeBatchCosts(), true, "the switch is on until it is turned off");
  await setPreference("showEstimatedProfit", false);
  assert.equal(await canSeeBatchCosts(), false, "profit is hidden in Settings");
  await setPreference("showEstimatedProfit", true);
  assert.equal(await canSeeBatchCosts(), true);
  await signInAs("salesperson");
  assert.equal(await canSeeBatchCosts(), false, "a salesperson");
  await Promise.all(appDb.tables.map((table) => table.clear()));
});
