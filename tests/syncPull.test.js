import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, db, setCurrentShopDatabase } from "../src/db/db.js";
import { addEvent, updateThing } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { pushOnce, readSyncState, resetServerAwake } from "../src/sync/push.js";
import { applyPullPage, mergePulledThing, pullOnce } from "../src/sync/pull.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Client sync 2, step 1: pull and apply, with two simulated devices (two databases of one shop)
// against the fake server.

const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
// Edit times just after the records are made (real time), within the server's one-day limit.
const T = Date.now() + 60_000;
const NAMES = ["pull-device-a", "pull-device-b"];
let devices = [];

function device(name, deviceId) {
  const database = createShopDatabase(SHOP, { name });
  database.deviceId = deviceId;
  return database;
}

// Runs app code with `db` pointing at the device's database.
async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

async function sync(database, server, fetchPage = server.fetchPage) {
  const pushed = await pushOnce(SHOP, { send: server.send, database });
  assert.equal(pushed.error, undefined);
  const pulled = await pullOnce(SHOP, { fetchPage, database });
  assert.equal(pulled.error, undefined);
  return pulled;
}

// The merged fields of a thing (local-only and envelope fields left out).
const merged = ({ fieldClock: _clock, nameLower: _lower, deviceId: _device, actorId: _actor, v: _v, syncStatus: _status, synced: _synced, ...rest }) => rest;

beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  devices = [device(NAMES[0], "device-a"), device(NAMES[1], "device-b")];
  for (const database of devices) await database.open();
  resetServerAwake();
});
afterEach(() => devices.forEach((database) => database.close()));

test("pull: two devices edit one product offline and converge, in either sync order", async () => {
  for (const order of [[0, 1, 0], [1, 0, 1]]) {
    for (const database of devices) await Promise.all(database.tables.map((table) => table.clear()));
    const [a, b] = devices;
    const server = createFakeServer({ shops: [SHOP] });
    const milo = await on(a, () => createProduct({ name: "Milo", price: "12" }));
    await sync(a, server);
    await sync(b, server);
    // Offline: A renames at T+1000, B changes the price at T+2000 and the name at T+500 (older).
    await updateThing(a.products, milo.id, { name: "Milo tin", updatedAt: T + 1000 });
    await updateThing(b.products, milo.id, { defaultPricePesewas: 1500, updatedAt: T + 2000 });
    await updateThing(b.products, milo.id, { category: "Drinks", updatedAt: T + 500 });
    for (const index of order) await sync(devices[index], server);
    await sync(devices[order[1]], server);
    const [onA, onB] = await Promise.all(devices.map((database) => database.products.get(milo.id)));
    assert.deepEqual(merged(onA), merged(onB), `order ${order}`);
    assert.equal(onA.name, "Milo tin");
    assert.equal(onA.defaultPricePesewas, 1500);
    assert.equal(onA.category, "Drinks");
    assert.deepEqual(onA.fieldClock, onB.fieldClock);
    assert.equal(server.thing(milo.id).data.name, "Milo tin");
    for (const database of devices) assert.equal(await database.outbox.count(), 0, "a pulled record is never sent back");
  }
});

test("pull: a tombstone beats an older update on both devices", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const milo = await on(a, () => createProduct({ name: "Milo", price: "12" }));
  await sync(a, server);
  await sync(b, server);
  await updateThing(a.products, milo.id, { deletedAt: T + 2000, updatedAt: T + 2000 });
  await updateThing(b.products, milo.id, { name: "Milo big", updatedAt: T + 1000 });
  await sync(a, server);
  await sync(b, server);
  await sync(a, server);
  for (const database of devices) {
    const product = await database.products.get(milo.id);
    assert.equal(product.deletedAt, T + 2000);
    assert.equal(product.name, "Milo big", "the older rename still merges, the record stays deleted");
  }
});

test("pull: duplicates and records the phone already has change nothing and are not sent back", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  await on(a, async () => {
    await createProduct({ name: "Milo", price: "12" });
    await recordCashSale({ amountPesewas: 1200 });
  });
  const first = await sync(a, server);
  assert.equal(first.received, 2);
  assert.equal(first.applied, 0, "its own records come back unchanged");
  const page = await server.fetchPage({ shopId: SHOP, since: 0, limit: 500 });
  assert.equal(await applyPullPage(a, page), 0);
  assert.equal(await applyPullPage(a, page), 0, "the same page twice");
  assert.equal(await a.outbox.count(), 0);
  assert.equal(await a.syncRejected.count(), 0);
  assert.equal(await a.transactions.count(), 1);
});

test("pull: an event with the same id and different content is kept out as a conflict; the phone's copy stays", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const sale = await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  await sync(a, server);
  const page = await server.fetchPage({ shopId: SHOP, since: 0, limit: 500 });
  page.events[0].payload.note = "changed elsewhere";
  const warn = console.warn;
  console.warn = () => {};
  try {
    await applyPullPage(a, page);
  } finally {
    console.warn = warn;
  }
  const [rejected] = await a.syncRejected.toArray();
  assert.deepEqual({ recordId: rejected.recordId, table: rejected.table, reason: rejected.reason }, { recordId: sale.id, table: "transactions", reason: "conflict" });
  assert.equal((await a.transactions.get(sale.id)).note, "");
});

test("pull: balances and on-hand are the same on both devices after credit, collection and stock on each", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const { debtId } = await on(a, () => recordCreditSale({ name: "Ama", phone: "0241234567", amountPesewas: 6000, ghanaCardNumber: "GHA-123456789-0" }));
  const rice = await on(a, async () => {
    const product = await createProduct({ name: "Rice", price: "9" });
    await setTrackStock(product.id, true);
    await recordStockIn({ productId: product.id, quantityMilli: 5000, unitCostPesewas: 800 });
    return product;
  });
  await sync(a, server);
  await sync(b, server);
  // Offline on both: B collects 1 000 and sells 2 rice; A collects 500 and adds 1 rice.
  await on(b, async () => {
    await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }] });
    await recordCashSale({ amountPesewas: 1800, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 2000, unit: "piece", unitPricePesewas: 900, total_amount: 1800 }] });
  });
  await on(a, async () => {
    await recordDebtCollection({ debtId, parts: [{ paymentMethod: "momo", amountPesewas: 500 }] });
    await recordStockIn({ productId: rice.id, quantityMilli: 1000 });
  });
  await sync(a, server);
  await sync(b, server);
  await sync(a, server);
  const [debtA, debtB] = await Promise.all(devices.map((database) => database.debts.get(debtId)));
  assert.equal(debtA.amountPesewas, 4500);
  assert.equal(debtB.amountPesewas, 4500);
  const [customerA, customerB] = await Promise.all(devices.map((database) => database.customers.get(debtA.customerId)));
  assert.equal(customerA.totalDebtPesewas, 4500);
  assert.equal(customerB.totalDebtPesewas, 4500);
  assert.equal(customerB.ghanaCardNumber ?? "", "", "the card number stayed on device A");
  assert.equal(customerA.ghanaCardNumber, "GHA-123456789-0");
  const [riceA, riceB] = await Promise.all(devices.map((database) => database.products.get(rice.id)));
  assert.equal(riceA.onHandMilli, 4000);
  assert.equal(riceB.onHandMilli, 4000);
  for (const table of ["transactions", "payments", "stockEvents", "debts", "customers", "products"]) {
    assert.equal(await a.table(table).count(), await b.table(table).count(), table);
  }
});

test("pull: pages until hasMore is false and stores only the pull reply's cursor", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  await on(a, async () => {
    for (let index = 0; index < 5; index += 1) await recordCashSale({ amountPesewas: 100 + index });
  });
  await pushOnce(SHOP, { send: server.send, database: a });
  const result = await pullOnce(SHOP, { fetchPage: (query) => server.fetchPage({ ...query, limit: 2 }), database: b });
  assert.equal(result.pages, 3);
  assert.equal(await b.transactions.count(), 5);
  assert.equal((await readSyncState(b)).cursor, server.cursor(SHOP));
  assert.equal((await readSyncState(a)).cursor, 0, "a push never moves the pull cursor");
});

test("pull: a failed page keeps what was applied and the cursor; status is error", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  await on(a, async () => {
    for (let index = 0; index < 3; index += 1) await recordCashSale({ amountPesewas: 100 + index });
  });
  await pushOnce(SHOP, { send: server.send, database: a });
  let calls = 0;
  const flaky = async (query) => {
    calls += 1;
    if (calls === 2) throw new Error("offline");
    return server.fetchPage({ ...query, limit: 2 });
  };
  const failed = await pullOnce(SHOP, { fetchPage: flaky, database: b });
  assert.equal(failed.error.message, "offline");
  assert.equal(await b.transactions.count(), 2);
  assert.equal((await readSyncState(b)).status, "error");
  const again = await pullOnce(SHOP, { fetchPage: flaky, database: b });
  assert.equal(again.error, undefined);
  assert.equal(await b.transactions.count(), 3);
});

test("pull: a salesperson's own sale returned without its cost is the same event, not a conflict", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const items_json = JSON.stringify([{ productId: "p-1", name: "Rice", quantityMilli: 1000, total_amount: 900, cost_at_sale_pesewas: 700 }]);
  await on(a, () => addEvent(a.transactions, { type: "sale", amountPesewas: 900, total_amount: 900, items_json }));
  await pushOnce(SHOP, { send: server.send, database: a });
  const result = await pullOnce(SHOP, { fetchPage: server.fetchPageAs("salesperson"), database: a });
  assert.equal(result.received, 1);
  assert.equal(await a.syncRejected.count(), 0);
});

test("mergePulledThing: later clock wins, a tie goes to the larger JSON text, an older field is kept", () => {
  const local = { id: "x", name: "B", phone: "1", updatedAt: 10, fieldClock: { name: { t: 10, d: "d1" }, phone: { t: 30, d: "d1" } } };
  const pulled = { id: "x", name: "A", phone: "2", updatedAt: 20, fieldClock: { name: { t: 10, d: "d1" }, phone: { t: 20, d: "d2" } } };
  assert.equal(mergePulledThing("customers", local, pulled), null, "same clock with a smaller text, older phone");
  const tie = mergePulledThing("customers", local, { ...pulled, name: "C" });
  assert.equal(tie.name, "C");
  assert.equal(tie.phone, "1");
  assert.equal(tie.nameLower, "c");
});
