import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createShopDatabase, currentShopDatabase, SHOP_SCHEMA } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { RETURNS_RECOUNT_KEY } from "../src/db/refusedReturns.js";
import { recordReturn } from "../src/db/returns.js";
import { closeShop, currentShopId, openShop, startShops } from "../src/db/shops.js";
import { recordStockArrived } from "../src/db/stock.js";
import { pullOnce } from "../src/sync/pull.js";
import { eventFromWire, toWire } from "../src/sync/wire.js";
import { returnRecord } from "../src/pos/returns/returnRecord.js";
import { sale, saleLine } from "./helpers/builders.js";

// Returns (2.5.0): a phone that updates pulls everything once more, and counts again the returns it kept.
const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAME = "returns-upgrade";

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
});

// A phone of version 5, as 2.4.0 left it.
async function versionFive(rows) {
  const old = new Dexie(NAME);
  old.version(5).stores(SHOP_SCHEMA);
  await old.open();
  for (const [table, records] of Object.entries(rows)) await old.table(table).bulkAdd(records);
  old.close();
}
async function open() {
  const database = Object.assign(createShopDatabase(SHOP, { name: NAME }), { deviceId: "device-a" });
  await database.open();
  return database;
}

test("the pull cursor goes back to 0 once, and never again", async () => {
  const state = { key: "sync", cursor: 57, serverEpoch: "e", lastPullAt: 5 };
  const outbox = [{ opId: "o-1", recordId: "r", table: "products", createdAt: 1, pushPriority: 0 }];
  await versionFive({ syncState: [state], outbox, transactions: [{ id: "t-1", type: "expense" }] });
  let database = await open();
  assert.equal(database.verno, 6);
  assert.deepEqual(await database.syncState.toArray(), [{ ...state, cursor: 0 }]);
  assert.deepEqual([await database.outbox.toArray(), await database.transactions.toArray()], [outbox, [{ id: "t-1", type: "expense" }]]);
  await database.syncState.update("sync", { cursor: 80 });
  database.close();
  database = await open();
  assert.equal((await database.syncState.get("sync")).cursor, 80);
  database.close();
});

test("a phone with 20,000 records pulls them again page by page: nothing twice, nothing changed, the return it missed is there", async () => {
  const at = 1_790_000_000_000;
  const wired = (record) => ({ ...toWire("transactions", { shopId: SHOP, deviceId: "device-b", v: 1, ...record })[0], soldBy: null });
  const sold = Array.from({ length: 20_000 }, (_, index) => ({
    ...sale({ amountPesewas: 1200, createdAt: at + index, items: [saleLine({ quantity: 1, unitPricePesewas: 1200 }, { saved: true })] }),
    id: `sale-${String(index).padStart(6, "0")}`
  }));
  const returned = {
    id: "return-1", ...returnRecord({
      sale: sold[5], paidBackPesewas: 1200, paidBackMethod: "cash", offDebtPesewas: 0, now: at + 30_000,
      lines: [{ lineIndex: 0, productId: null, quantityMilli: 1000, refundPesewas: 1200 }]
    })
  };
  const feed = [...sold, returned].map(wired);
  const held = feed.slice(0, 20_000).map((wire) => eventFromWire(wire).record);
  await versionFive({ transactions: held, syncState: [{ key: "sync", cursor: feed.length, serverEpoch: "e" }] });
  const database = await open();
  const asked = [];
  const fetchPage = async ({ since, limit }) => {
    asked.push(since);
    const events = feed.slice(since, since + limit);
    return { events, things: [], cursor: since + events.length, hasMore: since + limit < feed.length, latestSeq: feed.length, serverEpoch: "e" };
  };
  const result = await pullOnce(SHOP, { fetchPage, database });
  assert.equal(result.error, undefined);
  assert.deepEqual([asked[0], asked.length, result.received, result.applied], [0, 41, 20_001, 1]);
  assert.equal(await database.transactions.count(), 20_001);
  assert.deepEqual(await database.transactions.get(held[19_999].id), held[19_999]);
  assert.equal((await database.transactions.get("return-1")).type, "return");
  assert.equal(await database.syncRejected.count() + await database.outbox.count(), 0);
  asked.length = 0;
  await pullOnce(SHOP, { fetchPage, database });
  assert.deepEqual(asked, [20_001], "the next pull is only what is new");
  database.close();
});

test("the returns an older app kept are counted again when the shop opens, once", async () => {
  await startShops();
  const shopId = currentShopId();
  const bread = await createProduct({ name: "Bread", pricePesewas: 1200, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 0 } });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 10_000 }] });
  const { transactionId, debtId } = await recordCreditSale({
    amountPesewas: 7200, name: "Ama", saleItems: [saleLine({ productId: bread.id, name: "Bread", quantity: 6, unitPricePesewas: 1200 })]
  });
  await recordReturn({ saleId: transactionId, lines: [{ lineIndex: 0, quantityMilli: 2000, destination: "shelf" }] });
  const figures = async () => [(await currentShopDatabase().products.get(bread.id)).onHandMilli, (await currentShopDatabase().debts.get(debtId)).amountPesewas];
  const spoil = async () => {
    await currentShopDatabase().products.update(bread.id, { onHandMilli: 4000 });
    await currentShopDatabase().debts.update(debtId, { amountPesewas: 7200 });
  };
  const queued = await currentShopDatabase().outbox.count();
  await spoil();
  await currentShopDatabase().meta.delete(RETURNS_RECOUNT_KEY);
  await closeShop();
  await openShop(shopId);
  assert.deepEqual(await figures(), [6000, 4800]);
  assert.equal(await currentShopDatabase().outbox.count(), queued, "nothing to send for it");
  await spoil();
  await closeShop();
  await openShop(shopId);
  assert.deepEqual(await figures(), [4000, 7200], "not a second time");
});
