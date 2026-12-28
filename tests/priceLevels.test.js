import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase, SHOP_SCHEMA_V4 } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { addThing, updateThing } from "../src/db/envelope.js";
import { baseLevelId, hasPriceLevels, levelsActive } from "../src/db/priceLevels.js";
import { recordCashSale } from "../src/db/sales.js";
import { effectiveLevelId, priceFor } from "../src/lib/itemPrice.js";
import { repriceLines, repriceSaleParams } from "../src/lib/salePricing.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, readSyncState, resetServerAwake, saveSyncState } from "../src/sync/push.js";
import { eventFromWire, pulledThingFromWire } from "../src/sync/wire.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Price levels, data only (tests/fixtures/contract/README.md "Price levels"): the price function, pull and
// push of priceLevel and itemPrice, the version 5 upgrade with its one full pull, and the sale fields.

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/${name}`, import.meta.url), "utf8"));
const wholesale = fixture("things/priceLevel.json");
const price = fixture("things/itemPrice.json");
const sale = fixture("events/transaction-price-level.json");
const customer = fixture("things/customer.json");
customer.changes.priceLevelId = wholesale.id;
const SHOP = wholesale.shopId;
const AT = wholesale.at;
const thing = (id, kind, changes, at = AT) => ({ id, shopId: SHOP, kind, deviceId: wholesale.deviceId, at, changes });
// Every shop's base level, as the server makes it.
const base = thing("0193a8c0-0000-7000-8000-000000000800", "priceLevel", { name: null, isBase: true, sort: 0, archivedAt: null, createdAt: AT });
const milo = thing(price.changes.productId, "product", { name: "Milo 400g", defaultPricePesewas: 1200, createdAt: AT, deletedAt: null });

let database;

beforeEach(async () => {
  database = createShopDatabase(SHOP);
  await Dexie.delete(database.name);
  database.deviceId = "device-a";
  await database.open();
  setCurrentShopDatabase(database);
  resetServerAwake();
});
afterEach(() => {
  setCurrentShopDatabase(null);
  database.close();
});

// One push per group, so the pull gets them in this order (seq).
function serverWith(...groups) {
  const server = createFakeServer({ shops: [SHOP] });
  for (const group of groups) {
    const records = structuredClone(group);
    const answer = server.push({ shopId: SHOP, events: records.filter((r) => r.type), things: records.filter((r) => r.kind) });
    assert.deepEqual(answer.rejected, []);
  }
  return server;
}

async function pull(server, { limit = 1 } = {}) {
  const requests = [];
  const result = await pullOnce(SHOP, {
    database,
    fetchPage: async (query) => {
      requests.push(query.since);
      return server.fetchPage({ ...query, limit });
    }
  });
  assert.equal(result.error, undefined);
  return { ...result, requests };
}

const dump = async () => Object.fromEntries(await Promise.all(database.tables
  .filter((table) => !["meta", "syncState"].includes(table.name))
  .map(async (table) => [table.name, await table.toArray()])));

// --- priceFor ---

const item = { id: "item-1", defaultPricePesewas: 1200 };
const record = (priceLevelId, pricePesewas, more = {}) => ({ id: `p-${priceLevelId}-${pricePesewas}`, productId: "item-1", priceLevelId, pricePesewas, deletedAt: null, ...more });
const LEVELS = [{ id: "base", isBase: true }, { id: "whole" }, { id: "none" }, { id: "gone", archivedAt: 5 }, { id: "free" }, { id: "big" }];
const PRICES = [record("whole", 1000), record("gone", 900), record("free", 0), record("big", 1_000_000_000_000),
  record("early", 800), { ...record("whole", 700), productId: "another" }];

for (const [name, levelId, expected] of [
  ["the base level", "base", { pricePesewas: 1200, source: "level" }],
  ["no level", null, { pricePesewas: 1200, source: "level" }],
  ["a level with a price", "whole", { pricePesewas: 1000, source: "level" }],
  ["a level without a price", "none", { pricePesewas: 1200, source: "fallback" }],
  ["an unknown level with a price record: the base level", "early", { pricePesewas: 1200, source: "level" }],
  ["an archived level keeps its price", "gone", { pricePesewas: 900, source: "level" }],
  ["a level price of 0 counts as no price: the base price", "free", { pricePesewas: 1200, source: "fallback" }],
  ["a very large price", "big", { pricePesewas: 1_000_000_000_000, source: "level" }]
]) {
  test(`priceFor: ${name}`, () => {
    assert.deepEqual(priceFor(item, levelId, PRICES, "base", LEVELS), expected);
  });
}

test("priceFor: an item not priced yet, a removed price, two records, no fractions", () => {
  for (const defaultPricePesewas of [0, null, undefined, 12.5]) {
    assert.deepEqual(priceFor({ id: "item-1", defaultPricePesewas }, "none", [], "base"), { pricePesewas: null, source: "fallback" });
  }
  assert.deepEqual(priceFor(item, "whole", [record("whole", 1000, { deletedAt: 9 })], "base"), { pricePesewas: 1200, source: "fallback" });
  // A level record with no usable price is no record: the base price, never nothing.
  for (const pricePesewas of [0, null, undefined, 10.5]) {
    assert.deepEqual(priceFor(item, "whole", [record("whole", pricePesewas)], "base"), { pricePesewas: 1200, source: "fallback" });
  }
  const two = [record("whole", 1100, { updatedAt: 20 }), record("whole", 1000, { updatedAt: 10 })];
  assert.equal(priceFor(item, "whole", two, "base").pricePesewas, 1100);
  assert.equal(priceFor(item, "whole", [...two].reverse(), "base").pricePesewas, 1100);
});

test("effectiveLevelId: a missing, unknown, archived or removed level is the base level", () => {
  const levels = [{ id: "base", isBase: true }, { id: "whole", archivedAt: null }, { id: "old", archivedAt: 5 }, { id: "dead", deletedAt: 5 }];
  for (const levelId of [undefined, null, "", "not-pulled", "old", "dead"]) assert.equal(effectiveLevelId(levelId, levels), "base", String(levelId));
  assert.equal(effectiveLevelId("whole", levels), "whole");
  assert.equal(effectiveLevelId("base", levels), "base");
  assert.equal(effectiveLevelId("whole", []), null, "nothing pulled yet: there is no base level to name");
});

// --- Pull ---

test("pull: a price and a customer that arrive before their level are right after the last page", async () => {
  const server = serverWith([milo], [price], [customer], [wholesale], [base]);
  const result = await pull(server);

  assert.equal(result.requests.length, 5);
  const levels = await database.priceLevels.toArray();
  const stored = await database.customers.get(customer.id);
  assert.equal(stored.priceLevelId, wholesale.id);
  assert.equal(await baseLevelId(database), base.id);
  assert.deepEqual((await levelsActive(database)).map((level) => level.name), [null, "Wholesale"]);
  assert.equal(await hasPriceLevels(database), true);
  assert.deepEqual(priceFor(await database.products.get(milo.id), stored.priceLevelId, await database.itemPrices.toArray(), base.id, levels),
    { pricePesewas: 1000, source: "level" });
  assert.equal(await database.outbox.count(), 0, "nothing pulled is sent back");
});

test("pull: a removed price keeps its tombstone; an archived level keeps its name for old sales", async () => {
  const server = serverWith([base, wholesale, milo, price], [sale]);
  await pull(server);
  server.push({ shopId: SHOP, things: [thing(price.id, "itemPrice", { deletedAt: AT + 5 }, AT + 5), thing(wholesale.id, "priceLevel", { archivedAt: AT + 6 }, AT + 6)] });
  await pull(server);

  assert.equal((await database.itemPrices.get(price.id)).deletedAt, AT + 5);
  const named = await database.priceLevels.get((await database.transactions.get(sale.id)).priceLevelId);
  assert.equal(named.name, "Wholesale");
  assert.equal(named.archivedAt, AT + 6);
  assert.deepEqual((await levelsActive(database)).map((level) => level.id), [base.id]);
  assert.equal(await hasPriceLevels(database), false);
});

test("selectors: the base level first, then by sort", async () => {
  const level = (id, sort, isBase = false) => thing(id, "priceLevel", { name: isBase ? null : id, isBase, sort, archivedAt: null, createdAt: AT });
  await pull(serverWith([level("c", 3), level("a", 1), level("base", 9, true), level("b", 2)]));
  assert.deepEqual((await levelsActive(database)).map((entry) => entry.id), ["base", "a", "b", "c"]);
});

test("an older backend, with no levels at all: the pull works as before and there is one price", async () => {
  const plain = { ...customer, changes: { name: "Ama Mensah", createdAt: AT, deletedAt: null } };
  await pull(serverWith([milo, plain], [fixture("events/transaction.json")].map((event) => ({ ...event, shopId: SHOP }))));

  assert.equal(await database.customers.count(), 1);
  assert.equal(await database.transactions.count(), 1);
  assert.equal(await database.priceLevels.count() + await database.itemPrices.count(), 0);
  assert.equal(await baseLevelId(database), null);
  assert.equal(await hasPriceLevels(database), false);
  assert.deepEqual(priceFor(await database.products.get(milo.id), undefined, [], null), { pricePesewas: 1200, source: "level" });
});

test("hasPriceLevels: one level in use besides the base is enough, also with no base record held", async () => {
  const level = (id, more = {}) => ({ id, name: id, isBase: false, sort: 1, archivedAt: null, ...more });
  await database.priceLevels.add(level("whole"));
  assert.equal(await baseLevelId(database), null);
  assert.equal(await hasPriceLevels(database), true);
  await database.priceLevels.update("whole", { archivedAt: AT });
  await database.priceLevels.add(level("gone", { deletedAt: AT }));
  assert.equal(await hasPriceLevels(database), false, "archived and removed levels do not count");
});

// --- Push ---

test("push: a new level, its price and a sale at it go in one batch, shaped as the contract says", async () => {
  await addThing(database.priceLevels, { id: wholesale.id, ...wholesale.changes });
  await addThing(database.itemPrices, { id: price.id, productId: milo.id, priceLevelId: wholesale.id, pricePesewas: 1000, createdAt: AT });
  await recordCashSale({ amountPesewas: 1000, priceLevelId: wholesale.id });
  const bodies = [];
  const send = async (body) => {
    bodies.push(body);
    return { acceptedIds: [...body.events, ...body.things].map((r) => r.id), rejected: [] };
  };
  await pushOnce(SHOP, { send, database });

  assert.equal(bodies.length, 1);
  const [level, made] = bodies[0].things;
  assert.equal(level.kind, "priceLevel");
  assert.deepEqual(level.changes, wholesale.changes, "no deletedAt on a level");
  assert.equal(made.kind, "itemPrice");
  assert.deepEqual(made.changes, price.changes);
  assert.equal(bodies[0].events[0].payload.priceLevelId, wholesale.id);

  await updateThing(database.itemPrices, price.id, { deletedAt: AT + 9, updatedAt: AT + 9 });
  await pushOnce(SHOP, { send, database });
  assert.deepEqual(bodies[1].things.map((change) => [change.kind, change.changes]), [["itemPrice", { deletedAt: AT + 9 }]]);
});

// --- Sale fields ---

const lines = async (id) => {
  const stored = await database.transactions.get(id);
  return { level: stored.priceLevelId, lines: JSON.parse(stored.items_json).map((line) => [line.priceLevelId, line.priceSource]) };
};
const cart = [
  { productId: "item-1", name: "Milo", quantityMilli: 1000, unit: "piece", unitPricePesewas: 1000 },
  { productId: "item-2", name: "Rice", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500, priceSource: "fallback" },
  { productId: null, name: "Other amount", subtitle: "From Sell", quantityMilli: 1000, unit: "piece", unitPricePesewas: 100 }
];

test("sale: with a level, the sale and every line carry it; without one, neither does", async () => {
  const at = await recordCashSale({ amountPesewas: 1600, saleItems: cart, priceLevelId: "whole" });
  assert.deepEqual(await lines(at.id), { level: "whole", lines: [["whole", "level"], ["whole", "fallback"], ["whole", "manual"]] });

  const credit = await recordCreditSale({ name: "Ama", amountPesewas: 1600, saleItems: cart, priceLevelId: "whole" });
  assert.deepEqual(await lines(credit.transactionId), await lines(at.id));

  const typed = await recordCreditSale({ name: "Kofi", amountPesewas: 700, priceLevelId: "whole" });
  assert.deepEqual(await lines(typed.transactionId), { level: "whole", lines: [["whole", "manual"]] });

  const plain = await recordCashSale({ amountPesewas: 1000, saleItems: [cart[0]] });
  const stored = await database.transactions.get(plain.id);
  assert.equal("priceLevelId" in stored, false);
  assert.equal(/priceLevelId|priceSource/.test(stored.items_json), false);
});

test("sale: a repriced cart with a line too small to reprice saves lines that sum to the total shown", async () => {
  const items = [{ id: "item-1", defaultPricePesewas: 1000 }, { id: "item-2", defaultPricePesewas: 800 }];
  const book = {
    levels: [{ id: "base", isBase: true }, { id: "whole" }],
    itemPrices: items.map((item) => ({ productId: item.id, priceLevelId: "whole", pricePesewas: 400, deletedAt: null })),
    products: new Map(items.map((item) => [item.id, item]))
  };
  const saleItems = [cart[0], { productId: "item-2", name: "Rice", quantityMilli: 1, unit: "kg", unitPricePesewas: 800 }];
  const shown = repriceSaleParams({ amountPesewas: 1001, saleItems }, (held) => repriceLines(held, "whole", book));
  assert.equal(shown.amountPesewas, 401);

  const made = await recordCashSale({ amountPesewas: shown.amountPesewas, saleItems: shown.saleItems, priceLevelId: "whole" });
  const saved = JSON.parse((await database.transactions.get(made.id)).items_json);
  assert.deepEqual(saved.map((line) => [line.unitPricePesewas, line.total_amount]), [[400, 400], [800, 1]]);
  assert.equal(saved.reduce((sum, line) => sum + line.total_amount, 0), shown.amountPesewas);
});

test("sale: a price source that is not one of the three is refused", async () => {
  await assert.rejects(recordCashSale({ amountPesewas: 1000, saleItems: [{ ...cart[0], priceSource: "guess" }] }), /price level is invalid/);
  assert.equal(await database.transactions.count(), 0);
});

// --- The version 5 upgrade and its one full pull ---

const EPOCH_KEY = "sync";

// A version 4 database, as today's app left it: it pulled everything and kept neither price record.
async function versionFourDatabase(name, rows) {
  const old = new Dexie(name);
  old.version(3).stores({ ...SHOP_SCHEMA_V4, outbox: "opId, recordId, table, createdAt" });
  old.version(4).stores(SHOP_SCHEMA_V4);
  await old.open();
  for (const [table, records] of Object.entries(rows)) await old.table(table).bulkAdd(records);
  old.close();
}

async function reopen(rows) {
  database.close();
  await Dexie.delete(database.name);
  await versionFourDatabase(database.name, rows);
  database = createShopDatabase(SHOP);
  database.deviceId = "device-a";
  await database.open();
  setCurrentShopDatabase(database);
}

test("upgrade from version 4: every store and record stays, and only the pull cursor goes back to 0", async () => {
  const rows = Object.fromEntries(Object.keys(SHOP_SCHEMA_V4).map((name) => [name,
    [name === "settings" || name === "meta" ? { key: `${name}-1` }
      : name === "syncState" ? { key: EPOCH_KEY, cursor: 57, serverEpoch: "e", lastPullAt: 5 }
        : name === "outbox" ? { opId: "o-1", recordId: "r", table: "products", createdAt: 1, pushPriority: 0 }
          : name === "syncRejected" ? { id: 1, recordId: "r", table: "products", at: 1 }
            : { id: `${name}-1`, note: name }]]));
  await reopen(rows);

  for (const name of Object.keys(SHOP_SCHEMA_V4).filter((table) => table !== "syncState")) {
    assert.deepEqual(await database.table(name).toArray(), rows[name], name);
  }
  assert.deepEqual(await database.syncState.toArray(), [{ ...rows.syncState[0], cursor: 0 }]);
  assert.equal(await database.priceLevels.count() + await database.itemPrices.count(), 0);
});

test("upgrade: the skipped records arrive by one pull from 0, what was held stays the same, and a second apply changes nothing", async () => {
  const server = serverWith([base, wholesale, milo, price, customer], [sale]);
  const end = server.cursor(SHOP);
  const serverEpoch = server.pull({ shopId: SHOP, limit: 1 }).serverEpoch;
  const held = {
    customers: [pulledThingFromWire(server.thing(customer.id)).record],
    products: [pulledThingFromWire(server.thing(milo.id)).record],
    transactions: [eventFromWire(sale).record],
    syncState: [{ key: EPOCH_KEY, cursor: end, serverEpoch }]
  };
  await reopen(held);

  const first = await pull(server, { limit: 2 });
  assert.equal(first.requests[0], 0);
  assert.equal(first.cursor, end);
  for (const table of ["customers", "products", "transactions"]) {
    assert.deepEqual(await database.table(table).toArray(), held[table], table);
  }
  assert.equal(await database.priceLevels.count(), 2);
  assert.equal(await database.itemPrices.count(), 1);
  assert.equal(await database.syncRejected.count() + await database.outbox.count(), 0);

  // The second launch: no second reset.
  database.close();
  await database.open();
  assert.equal((await readSyncState(database)).cursor, end);
  assert.deepEqual((await pull(server, { limit: 2 })).requests, [end]);

  const before = await dump();
  await saveSyncState(database, { cursor: 0 });
  const again = await pull(server, { limit: 2 });
  assert.equal(again.applied, 0);
  assert.deepEqual(await dump(), before);
});

test("a second signature of one credit is noted once, however often it is pulled", async () => {
  const signature = (id) => ({ id, shopId: SHOP, deviceId: "d", actorId: "a", type: "signature", v: 1, createdAt: AT, reversalOf: null, payload: { targetType: "debt", targetId: "debt-1", method: "drawn", source: "sale" } });
  await database.signatures.add(eventFromWire(signature("mine")).record);
  const server = serverWith([signature("theirs")]);
  await pull(server);
  await saveSyncState(database, { cursor: 0 });
  await pull(server);
  assert.equal(await database.syncRejected.count(), 1);
});
