import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordStockArrived, recordStockCount, recordStockCounts } from "../src/db/stock.js";
import { STOCK_SALE_TYPES } from "../src/utils/derivedStock.js";
import { product, productIdFor, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// rules_global.stock_saves_one_pass: Count stock and Stock arrived read every sale once per Save, and write
// exactly what they wrote when each item had its own recount.
const ITEMS = 24;
const SALES = 300; // more than two read batches of 128
const SEEDS = [1, 2, 3, 4, 5, 6];
const T = Date.UTC(2026, 10, 1, 9);
const NOW = T + 86_400_000;
const itemId = (index) => productIdFor(1 + index);

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

// Items with stock, sales of every type (an item twice in one sale, a keypad line, an item that is not
// counted, text that cannot be read) and undone sales, whose reversal sorts before or after the sale.
async function seedShop(seed) {
  const random = randomBelow(seed);
  const products = Array.from({ length: ITEMS + 1 }, (_, index) => product({
    id: itemId(index), name: `Item ${index}`, trackStock: index < ITEMS, defaultPricePesewas: 500, createdAt: T, updatedAt: T,
    // Some items have no cost, and some hold a wrong cached on-hand, which a save puts right.
    ...(index % 3 !== 0 && { cost_price_pesewas: 200 + index }),
    ...(index < ITEMS && { onHandMilli: index % 4 === 0 ? 999_000 : 0 })
  }));
  const stockEvents = Array.from({ length: ITEMS * 3 }, (_, index) => stockEvent({
    productId: itemId(index % ITEMS), quantity: 5 + random(40), createdAt: T + index
  }));
  const sales = Array.from({ length: SALES }, (_, index) => {
    const first = random(ITEMS);
    const items = [first, random(ITEMS), first, ITEMS].map((item) => saleLine({ productId: itemId(item), quantity: 1 + random(3) }, { saved: true }));
    // Its own total on each keypad line, so no two sales have the same text (assertOnePass).
    items.push(saleLine({ name: "Keypad", totalPesewas: 300 + index }));
    return sale({
      id: productIdFor(10_000 + index), type: STOCK_SALE_TYPES[random(STOCK_SALE_TYPES.length)], items, createdAt: T + 1_000 + index,
      ...(index % 50 === 7 && { items_json: `not json ${index}` })
    });
  });
  const reversals = sales.filter((_, index) => index % 9 === 0)
    .map((original, index) => saleReversal(original, { id: productIdFor((index % 2 ? 1_000 : 90_000) + index), createdAt: T + 5_000 }));
  await db.products.bulkAdd(products);
  await db.stockEvents.bulkAdd(stockEvents);
  await db.transactions.bulkAdd([...sales, ...reversals]);
  return { random, sales, reversals };
}

async function snapshot() {
  const [products, stockEvents, transactions] = await Promise.all([db.products.toArray(), db.stockEvents.toArray(), db.transactions.toArray()]);
  return { products: new Map(products.map((item) => [item.id, item])), stockEvents, transactions };
}

// The code before this change, as a plain calculation: the on-hand of ONE item from every stock event and
// every sale, worked out again each time it is asked for.
function recountOne(shop, productId) {
  const undone = new Set(shop.transactions.filter(({ type }) => type === "income_reversal").map(({ reversalOfTransactionId }) => reversalOfTransactionId));
  let onHand = 0;
  for (const event of shop.stockEvents) if (event.productId === productId) onHand += event.signedQuantityMilli;
  for (const { id, type, items_json } of shop.transactions) {
    if (!STOCK_SALE_TYPES.includes(type) || undone.has(id)) continue;
    let lines = [];
    try {
      lines = JSON.parse(items_json);
    } catch { /* a sale that cannot be read takes nothing away */ }
    for (const line of lines) if (line.productId === productId) onHand -= line.quantityMilli;
  }
  return onHand;
}

// Before: the event was added, then the item was recounted and its cache written, item by item.
function saveOne(shop, event) {
  shop.stockEvents.push(event);
  shop.products.get(event.productId).onHandMilli = recountOne(shop, event.productId);
  return event;
}

function countsBefore(shop, counts) {
  const saved = [];
  for (const { productId, countedQuantityMilli, reason } of counts) {
    const onHand = recountOne(shop, productId);
    if (countedQuantityMilli === onHand) continue;
    saved.push(saveOne(shop, {
      productId, kind: "count", countedQuantityMilli, signedQuantityMilli: countedQuantityMilli - onHand, ...(reason && { reason }), note: "", createdAt: NOW
    }));
  }
  return saved;
}

function arrivedBefore(shop, lines) {
  return lines.map(({ productId, quantityMilli, unitCostPesewas = null, newPricePesewas = null }) => {
    const item = shop.products.get(productId);
    const cost = unitCostPesewas ?? item.cost_price_pesewas ?? null;
    const event = saveOne(shop, {
      productId, kind: "in", signedQuantityMilli: quantityMilli, ...(cost !== null && { unitCostPesewas: cost }), note: "", createdAt: NOW
    });
    if (unitCostPesewas !== null) item.cost_price_pesewas = unitCostPesewas;
    if (newPricePesewas) item.defaultPricePesewas = newPricePesewas;
    return event;
  });
}

const content = ({ id: _id, shopId: _shop, deviceId: _device, actorId: _actor, v: _v, deliveryId: _delivery, ...event }) => event;
const figures = (products) => [...products.values()].map(({ id, onHandMilli, cost_price_pesewas, defaultPricePesewas }) => ({ id, onHandMilli, cost_price_pesewas, defaultPricePesewas }));

async function assertSameAsBefore(saved, expectedEvents, shop, eventsAtStart) {
  assert.deepEqual(saved.map(content), expectedEvents);
  const now = await snapshot();
  const stored = now.stockEvents.filter(({ id }) => saved.some((event) => event.id === id));
  assert.equal(stored.length, expectedEvents.length);
  assert.equal(now.stockEvents.length, eventsAtStart + expectedEvents.length);
  assert.deepEqual(figures(now.products), figures(shop.products));
  assert.equal((await db.outbox.toArray()).filter(({ table }) => table === "stockEvents").length, expectedEvents.length, "each event waits to be sent once");
}

test("Count stock writes the same events and on-hand as a recount per item", async () => {
  for (const seed of SEEDS) {
    await Promise.all(db.tables.filter(({ name }) => name !== "meta").map((table) => table.clear()));
    const { random } = await seedShop(seed);
    const shop = await snapshot();
    const eventsAtStart = shop.stockEvents.length;
    const counts = Array.from({ length: ITEMS }, (_, index) => {
      const onHand = recountOne(shop, itemId(index));
      // Every fifth number is the one the app has (nothing to write); a lower one has a reason.
      const countedQuantityMilli = index % 5 === 0 ? Math.max(onHand, 0) : random(60) * 1_000;
      return { productId: itemId(index), countedQuantityMilli, ...(countedQuantityMilli < onHand && { reason: "lost" }) };
    });
    // The same item counted twice in one Save: the second count starts from the first.
    counts.push({ productId: itemId(1), countedQuantityMilli: 3_000 });
    const expected = countsBefore(shop, counts);
    assert.ok(expected.length > 10 && expected.length < counts.length);
    await assertSameAsBefore(await recordStockCounts({ counts, now: NOW }), expected, shop, eventsAtStart);
  }
});

test("Stock arrived writes the same events, on-hand, costs and prices as a recount per line", async () => {
  for (const seed of SEEDS) {
    await Promise.all(db.tables.filter(({ name }) => name !== "meta").map((table) => table.clear()));
    const { random } = await seedShop(seed);
    const shop = await snapshot();
    const eventsAtStart = shop.stockEvents.length;
    const lines = Array.from({ length: 20 }, (_, index) => ({
      productId: itemId(index), quantityMilli: (1 + random(30)) * 1_000,
      ...(index % 2 === 0 && { unitCostPesewas: 100 + random(200) }),
      ...(index % 4 === 0 && { newPricePesewas: 600 + random(200) })
    }));
    // The same item on a second line.
    lines.push({ productId: itemId(3), quantityMilli: 2_000 });
    const expected = arrivedBefore(shop, lines);
    await assertSameAsBefore(await recordStockArrived({ lines, now: NOW }), expected, shop, eventsAtStart);
  }
});

// How often each transaction is read from the database, and each sale's lines are parsed, while `work` runs.
async function readsOf(sales, work) {
  const reads = new Map();
  const parses = new Map();
  const texts = new Set(sales.map(({ items_json }) => items_json));
  const count = (record) => {
    reads.set(record.id, (reads.get(record.id) ?? 0) + 1);
    return record;
  };
  const parse = JSON.parse;
  db.transactions.hook("reading", count);
  JSON.parse = (text, ...rest) => {
    if (texts.has(text)) parses.set(text, (parses.get(text) ?? 0) + 1);
    return parse(text, ...rest);
  };
  try {
    await work();
  } finally {
    JSON.parse = parse;
    db.transactions.hook("reading").unsubscribe(count);
  }
  return { reads, parses };
}

async function assertOnePass(work) {
  const { sales, reversals } = await seedShop(7);
  // A sale's text must name that sale alone, or one parse could hide another.
  assert.equal(new Set(sales.map(({ items_json }) => items_json)).size, SALES);
  const { reads, parses } = await readsOf(sales, work);
  assert.deepEqual(sales.map(({ id }) => reads.get(id)), sales.map(() => 1), "each sale is read once");
  const undone = new Set(reversals.map(({ reversalOfTransactionId }) => reversalOfTransactionId));
  assert.deepEqual(
    sales.map(({ items_json }) => parses.get(items_json) ?? 0),
    sales.map(({ id }) => (undone.has(id) ? 0 : 1)),
    "each sale that counts is parsed once"
  );
}

test("a Count of 20 changed items reads and parses each sale once", () => assertOnePass(async () => {
  const saved = await recordStockCounts({ counts: Array.from({ length: 20 }, (_, index) => ({ productId: itemId(index), countedQuantityMilli: 900_000 + index * 1_000 })) });
  assert.equal(saved.length, 20);
}));

test("a Stock arrived of 20 lines reads and parses each sale once", () => assertOnePass(async () => {
  const saved = await recordStockArrived({ lines: Array.from({ length: 20 }, (_, index) => ({ productId: itemId(index), quantityMilli: 1_000, unitCostPesewas: 350, newPricePesewas: 700 })) });
  assert.equal(saved.length, 20);
}));

test("a count of one item reads and parses each sale once", () => assertOnePass(() =>
  recordStockCount({ productId: itemId(2), countedQuantityMilli: 900_000 })));
