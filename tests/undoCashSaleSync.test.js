import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { recordStockArrived } from "../src/db/stock.js";
import { createPosTransactionRows } from "../src/pos/transactionFeed.js";
import { applyPullPage, pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { saleLine } from "./helpers/builders.js";

// V2-6 run 2 (rules_global.undo_cash_sale points 2, 4 and 5): an undone cash sale on the way from the
// owner's phone to a salesperson's: two databases of one shop against the fake server.

const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAMES = ["undo-sync-owner", "undo-sync-second", "undo-sync-seller"];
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

async function push(database, send = server.send) {
  const result = await pushOnce(SHOP, { send, database });
  assert.equal(result.error, undefined);
  return result;
}

async function pull(database, role = "owner") {
  const result = await pullOnce(SHOP, { fetchPage: server.fetchPageAs(role), database });
  assert.equal(result.error, undefined);
}

// Bread with 10 on hand, on every phone.
async function breadEverywhere() {
  const bread = await on(owner, async () => {
    const item = await createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 0 } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10_000 }] });
    return item;
  });
  await push(owner);
  await pull(second);
  await pull(seller, "salesperson");
  return bread;
}

const sellThree = (database, bread) => on(database, () => recordCashSale({
  amountPesewas: 1500, saleItems: [saleLine({ productId: bread.id, name: "Bread", quantity: 3, unitPricePesewas: 500 })]
}));
const undo = (database, sale, from = "strip") => on(database, () => undoCashSale(sale.id, { from }));
const onHand = async (database, bread) => (await database.products.get(bread.id)).onHandMilli;
// The rows that are still sales (an undone one stays on 24 as a muted row, undone: true).
const rowsOn = async (database) => createPosTransactionRows(await database.transactions.toArray()).filter((row) => !row.undone).length;

test("owner to salesperson: the sale first, then its undo on a later sync; on hand is right after each", async () => {
  const bread = await breadEverywhere();
  const sale = await sellThree(owner, bread);
  await push(owner);
  await pull(seller, "salesperson");
  assert.deepEqual([await onHand(seller, bread), await rowsOn(seller)], [7_000, 1]);

  const { reversalId } = await undo(owner, sale);
  await push(owner);
  await pull(seller, "salesperson");
  assert.deepEqual([await onHand(seller, bread), await rowsOn(seller)], [10_000, 0]);
  const pulled = await seller.transactions.get(reversalId);
  assert.deepEqual([pulled.type, pulled.reversalOfTransactionId, pulled.reversalOf], ["income_reversal", sale.id, sale.id]);
  for (const database of [owner, seller]) {
    assert.equal(await database.outbox.count(), 0);
    assert.equal(await database.syncRejected.count(), 0);
  }
  await assert.rejects(undo(seller, sale), { code: "alreadyUndone" });
});

test("offline until both are saved: one page, or separate pages in both arrival orders, end the same", async () => {
  const bread = await breadEverywhere();
  const { cursor: start } = await server.fetchPage({ shopId: SHOP });
  const sale = await sellThree(owner, bread);
  const { reversalId } = await undo(owner, sale);
  assert.equal((await push(owner)).accepted, 2);
  const page = await server.fetchPageAs("salesperson")({ shopId: SHOP, since: start });
  assert.deepEqual(page.events.map((event) => event.id), [sale.id, reversalId], "the sale's outbox row goes first");
  const [saleEvent, reversalEvent] = page.events;
  const kept = await seller.products.get(bread.id);

  const orders = {
    "one page": [[[saleEvent, reversalEvent], 10_000]],
    "one page, the undo first": [[[reversalEvent, saleEvent], 10_000]],
    "the sale first": [[[saleEvent], 7_000], [[reversalEvent], 10_000]],
    "the undo first": [[[reversalEvent], 10_000], [[saleEvent], 10_000]]
  };
  for (const [name, pages] of Object.entries(orders)) {
    await seller.transactions.clear();
    await seller.products.put(kept);
    for (const [events, expected] of pages) {
      assert.equal(await applyPullPage(seller, { events: structuredClone(events), things: [], cursor: page.cursor }), events.length);
      assert.equal(await onHand(seller, bread), expected, name);
    }
    assert.equal(await rowsOn(seller), 0, `${name}: no sale in the list`);
  }
});

test("a refused undo: kept in Not sent, undone here, still a sale on the other phone", async () => {
  const bread = await breadEverywhere();
  const sale = await sellThree(owner, bread);
  await push(owner);
  const { reversalId } = await undo(owner, sale);
  // The answer a salesperson's account would get (README, "What a salesperson may push").
  const result = await push(owner, async (body) => ({ acceptedIds: [], rejected: body.events.map(({ id }) => ({ id, reason: "owner_only" })), cursor: 0 }));
  assert.equal(result.rejected, 1);
  assert.deepEqual((await owner.syncRejected.toArray()).map(({ recordId, reason }) => [recordId, reason]), [[reversalId, "owner_only"]]);
  assert.equal(await owner.outbox.count(), 0);
  assert.deepEqual([await onHand(owner, bread), await rowsOn(owner)], [10_000, 0]);
  await pull(seller, "salesperson");
  assert.deepEqual([await onHand(seller, bread), await rowsOn(seller)], [7_000, 1]);
  await assert.rejects(undo(owner, sale), { code: "alreadyUndone" });
});

test("two owner phones undo one sale offline: both are accepted and count once on every phone", async () => {
  const bread = await breadEverywhere();
  const sale = await sellThree(owner, bread);
  await push(owner);
  await pull(second);
  await undo(owner, sale);
  await undo(second, sale);
  for (const database of [owner, second]) assert.equal((await push(database)).accepted, 1);
  await pull(owner);
  await pull(second);
  await pull(seller, "salesperson");
  for (const database of [owner, second, seller]) {
    assert.equal(await database.transactions.where("type").equals("income_reversal").count(), 2);
    assert.deepEqual([await onHand(database, bread), await rowsOn(database)], [10_000, 0]);
    assert.equal(await database.syncRejected.count(), 0);
  }
});
