import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, db, setCurrentShopDatabase, shopDatabaseName } from "../src/db/db.js";
import { putThing } from "../src/db/envelope.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, currentShopId, getShopRecord } from "../src/db/shops.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { joinShop } from "../src/sync/join.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Client sync 2, step 5: a second device joins a shop and sees everything the first one saved.

const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const FIRST = "join-first-device";
let first;

async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

beforeEach(async () => {
  await closeShop();
  for (const name of [FIRST, shopDatabaseName(SHOP)]) await Dexie.delete(name);
  await appDb.shops.clear();
  first = createShopDatabase(SHOP, { name: FIRST });
  first.deviceId = "first-device";
  await first.open();
  resetServerAwake();
});
afterEach(async () => {
  await closeShop();
  first.close();
});

async function fillFirstDevice() {
  const now = Date.now();
  await putThing(first.shop, { id: SHOP, shopId: SHOP, name: "Ama Provisions", country: "GH", currency: "GHS", currencyExponent: 2, createdAt: now, v: 1, deletedAt: null });
  return on(first, async () => {
    const { debtId } = await recordCreditSale({ name: "Ama", phone: "0241234567", amountPesewas: 6000 });
    await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2500 }] });
    const rice = await createProduct({ name: "Rice", price: "9" });
    await setTrackStock(rice.id, true);
    await recordStockIn({ productId: rice.id, quantityMilli: 5000, unitCostPesewas: 800 });
    await recordCashSale({ amountPesewas: 900, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 1000, unit: "piece", unitPricePesewas: 900, total_amount: 900 }] });
    return { debtId, riceId: rice.id };
  });
}

test("join: a second device gets every record, the shop name and the same balances and on-hand", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  const { debtId, riceId } = await fillFirstDevice();
  let pushed;
  do pushed = await pushOnce(SHOP, { send: server.send, database: first });
  while (pushed.remaining);
  const row = await joinShop(SHOP, { fetchPage: (query) => server.fetchPage({ ...query, limit: 3 }) });
  assert.equal(row.name, "Ama Provisions");
  assert.equal(currentShopId(), SHOP);
  assert.equal(db.name, shopDatabaseName(SHOP));
  assert.equal((await getShopRecord()).name, "Ama Provisions");
  for (const table of ["transactions", "payments", "stockEvents", "debts", "customers", "products"]) {
    assert.equal(await db.table(table).count(), await first.table(table).count(), table);
  }
  const [debt, firstDebt] = [await db.debts.get(debtId), await first.debts.get(debtId)];
  assert.equal(debt.amountPesewas, 3500);
  assert.equal(debt.amountPesewas, firstDebt.amountPesewas);
  assert.equal((await db.customers.get(debt.customerId)).totalDebtPesewas, 3500);
  assert.equal((await db.products.get(riceId)).onHandMilli, 4000);
  assert.equal(await db.outbox.count(), 0, "nothing pulled is queued to go back");
});

test("join: a join cut off half way finishes on the next call; the shop is listed only when complete", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  await fillFirstDevice();
  let pushed;
  do pushed = await pushOnce(SHOP, { send: server.send, database: first });
  while (pushed.remaining);
  let calls = 0;
  const flaky = async (query) => {
    calls += 1;
    if (calls === 2) throw new Error("offline");
    return server.fetchPage({ ...query, limit: 3 });
  };
  await assert.rejects(joinShop(SHOP, { fetchPage: flaky }), /offline/);
  assert.equal(await appDb.shops.count(), 0);
  await joinShop(SHOP, { fetchPage: flaky });
  assert.equal(await appDb.shops.count(), 1);
  assert.equal(await db.transactions.count(), await first.transactions.count());
});
