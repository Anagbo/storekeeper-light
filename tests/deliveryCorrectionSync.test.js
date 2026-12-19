import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { correctDeliveryLine, recordStockArrived, recordStockCount, undoStockArrivedSave } from "../src/db/stock.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { eventFromWire, eventToWire } from "../src/sync/wire.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { saleLine } from "./helpers/builders.js";

// rules_global.delivery_correction (D6 run 1), sync both ways: two owner phones and a salesperson's phone of
// one shop against the fake server.
const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAMES = ["correction-sync-owner", "correction-sync-second", "correction-sync-seller"];
const HOUR = 3_600_000;
// Some hours ago, so no time here is ahead of the clock.
const START = Date.now() - 10 * HOUR;
let owner;
let second;
let seller;
let server;

beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  [owner, second, seller] = NAMES.map((name) => {
    const database = createShopDatabase(SHOP, { name });
    database.deviceId = `device-${name}`;
    return database;
  });
  for (const database of [owner, second, seller]) await database.open();
  server = createFakeServer({ shops: [SHOP] });
  resetServerAwake();
});
afterEach(() => [owner, second, seller].forEach((database) => database.close()));

// Runs app code with `db` pointing at the phone's database.
async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

async function push(database) {
  const result = await pushOnce(SHOP, { send: server.send, database });
  assert.equal(result.error, undefined);
  assert.equal(await database.outbox.count(), 0);
  assert.equal(await database.syncRejected.count(), 0);
  return result;
}

async function pull(database, role = "owner") {
  const result = await pullOnce(SHOP, { fetchPage: server.fetchPageAs(role), database });
  assert.equal(result.error, undefined);
}

async function everywhere(from = owner) {
  await push(from);
  for (const database of [owner, second]) await pull(database);
  await pull(seller, "salesperson");
}

// Rice with two deliveries backdated to one day (100 typed for 10, then 10) and 12 sold, on every phone.
async function riceEverywhere() {
  const arrivedAt = new Date(new Date(START).getFullYear(), new Date(START).getMonth(), new Date(START).getDate() - 3).getTime();
  const result = await on(owner, async () => {
    const rice = await createProduct({ name: "Rice", pricePesewas: 500, costPricePesewas: 300, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    const [wrong] = await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 100_000, unitCostPesewas: 300 }], arrivedAt, now: START });
    await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 10_000, unitCostPesewas: 350 }], arrivedAt, now: START + HOUR });
    await recordCashSale({ amountPesewas: 6_000, saleItems: [saleLine({ productId: rice.id, name: "Rice", quantity: 12, unitPricePesewas: 500 })], now: START + 2 * HOUR });
    return { rice, wrong };
  });
  await everywhere();
  return result;
}

const riceOn = (database, rice) => database.products.get(rice.id);
const batchesOn = async (database, rice, withCost = true) => (await loadStockBatches({ productIds: [rice.id], withCost }, database)).get(rice.id);

test("the new event goes to the wire and back with correctionOf, and no field is lost", async () => {
  const { wrong } = await riceEverywhere();
  const { reversal, event } = await on(owner, () => correctDeliveryLine({ stockEventId: wrong.id, quantityMilli: 10_000, unitCostPesewas: 320, now: START + 3 * HOUR }));
  const wire = JSON.parse(JSON.stringify(eventToWire("stockEvents", event)));
  assert.deepEqual([wire.payload.correctionOf, wire.reversalOf], [wrong.id, null]);
  assert.deepEqual(eventFromWire(wire), { table: "stockEvents", record: event });
  assert.equal(eventToWire("stockEvents", reversal).reversalOf, wrong.id);
});

test("a correction reaches the other phones: the same events, on hand, item cost and batches", async () => {
  const { rice, wrong } = await riceEverywhere();
  assert.equal((await riceOn(second, rice)).onHandMilli, 98_000);
  const { reversal, event } = await on(owner, () => correctDeliveryLine({ stockEventId: wrong.id, quantityMilli: 10_000, unitCostPesewas: 320, now: START + 3 * HOUR }));
  assert.deepEqual((await owner.outbox.toArray()).map(({ recordId }) => recordId), [reversal.id, event.id], "the reversal is sent first");
  await everywhere();

  assert.deepEqual(await second.stockEvents.get(event.id), event);
  const pulled = await seller.stockEvents.get(event.id);
  assert.equal(pulled.correctionOf, wrong.id);
  assert.equal("unitCostPesewas" in pulled, false, "a salesperson's phone gets no cost");
  for (const database of [owner, second, seller]) assert.equal((await riceOn(database, rice)).onHandMilli, 8_000);
  const here = await batchesOn(owner, rice);
  assert.deepEqual(here.batches.map((batch) => [batch.id === event.id, batch.soldMilli, batch.costOfSoldPesewas]), [[true, 10_000, 3_200], [false, 2_000, 700]]);
  assert.deepEqual(await batchesOn(second, rice), here);
  assert.deepEqual(await batchesOn(seller, rice, false), await batchesOn(owner, rice, false));
});

test("the other way: the second phone corrects the newest delivery, and its cost reaches the first", async () => {
  const { rice } = await riceEverywhere();
  const newest = (await second.stockEvents.toArray()).find(({ unitCostPesewas }) => unitCostPesewas === 350);
  await on(second, () => correctDeliveryLine({ stockEventId: newest.id, quantityMilli: 5_000, unitCostPesewas: 360, now: START + 3 * HOUR }));
  await everywhere(second);
  const { onHandMilli, cost_price_pesewas } = await riceOn(owner, rice);
  assert.deepEqual([onHandMilli, cost_price_pesewas], [93_000, 360]);
  // The first phone now knows: the same line cannot be corrected again.
  await assert.rejects(on(owner, () => correctDeliveryLine({ stockEventId: newest.id, quantityMilli: 6_000, now: START + 4 * HOUR })), { code: "alreadyCorrected" });
});

test("a count pulled from another phone refuses the correction", async () => {
  const { rice, wrong } = await riceEverywhere();
  await on(second, () => recordStockCount({ productId: rice.id, countedQuantityMilli: 8_000, now: START + 3 * HOUR }));
  await everywhere(second);
  await assert.rejects(on(owner, () => correctDeliveryLine({ stockEventId: wrong.id, quantityMilli: 10_000, now: START + 4 * HOUR })), { code: "countedSince" });
});

test("a Save undone before or after it was sent: the other phones end with the goods, cost and price of before", async () => {
  const { rice } = await riceEverywhere();
  const before = await riceOn(owner, rice);
  for (const sentFirst of [false, true]) {
    const now = START + (sentFirst ? 5 : 4) * HOUR;
    const { undo } = await on(owner, () => recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 400, newPricePesewas: 700 }], now }));
    if (sentFirst) {
      await everywhere();
      assert.deepEqual([(await riceOn(second, rice)).onHandMilli, (await riceOn(second, rice)).defaultPricePesewas], [99_000, 700]);
    }
    await on(owner, () => undoStockArrivedSave(undo, { now: now + 5_000 }));
    await everywhere();
    for (const database of [owner, second]) {
      const { onHandMilli, cost_price_pesewas, defaultPricePesewas } = await riceOn(database, rice);
      assert.deepEqual([onHandMilli, cost_price_pesewas, defaultPricePesewas], [98_000, before.cost_price_pesewas, before.defaultPricePesewas]);
    }
  }
});
