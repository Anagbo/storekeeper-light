import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { updateCustomerProfile } from "../src/db/debtLedger.js";
import { requeueAll } from "../src/db/envelope.js";
import { countLocalRecords } from "../src/db/localRecords.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, readSyncState, resetServerAwake, saveSyncState } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// A later server may send record kinds this app does not know: an unknown kind is skipped and the pull
// cursor moves past it. The price level fields of a customer and a sale (priceLevelId, priceSource;
// tests/fixtures/contract/README.md "Price levels") are carried through unchanged.

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/${name}`, import.meta.url), "utf8"));
const wholesale = fixture("things/priceLevel.json");
const price = fixture("things/itemPrice.json");
const sale = fixture("events/transaction-price-level.json");
const customer = fixture("things/customer.json");
customer.changes.priceLevelId = wholesale.id;
// Every shop's base level, as the server makes it.
const base = {
  ...wholesale,
  id: "0193a8c0-0000-7000-8000-000000000800",
  changes: { name: null, isBase: true, sort: 0, archivedAt: null, createdAt: wholesale.changes.createdAt }
};
const SHOP = wholesale.shopId;
const UNKNOWN_IDS = new Set([base.id, wholesale.id, price.id]);

let database;

beforeEach(async () => {
  // The default name, so countLocalRecords finds it.
  database = createShopDatabase(SHOP);
  await Dexie.delete(database.name);
  database.deviceId = "device-a";
  await database.open();
  resetServerAwake();
});
afterEach(() => database.close());

function serverWith(things, events = []) {
  const server = createFakeServer({ shops: [SHOP] });
  const answer = server.push({ shopId: SHOP, things: structuredClone(things), events: structuredClone(events) });
  assert.deepEqual(answer.rejected, []);
  return server;
}

// The server's price records under kind names no app knows.
const asLaterKinds = (page) => ({
  ...page,
  things: page.things.map((thing) => (UNKNOWN_IDS.has(thing.id) ? { ...thing, kind: `later-${thing.kind}` } : thing))
});

// One record a page, so some pages hold nothing this app knows.
async function pullAll(server, rename = (page) => page) {
  const requests = [];
  const result = await pullOnce(SHOP, {
    database,
    fetchPage: async (query) => {
      requests.push(query.since);
      return rename(await server.fetchPage({ ...query, limit: 1 }));
    }
  });
  assert.equal(result.error, undefined);
  return { ...result, requests };
}

async function assertCursorAtEnd(server, result) {
  const state = await readSyncState(database);
  assert.equal(result.cursor, server.cursor(SHOP));
  assert.equal(state.cursor, server.cursor(SHOP));
  assert.equal(state.status, "idle");
  assert.equal(state.lastError, "");
  assert.equal(state.pullPending, false);
}

// The unknown records are kept in no table, queued for nothing and refused as nothing.
async function assertNotKept() {
  for (const table of database.tables) {
    const kept = (await table.toArray()).filter((row) => UNKNOWN_IDS.has(row.id) || UNKNOWN_IDS.has(row.recordId));
    assert.deepEqual(kept, [], table.name);
  }
  assert.equal(await database.syncRejected.count(), 0);
  assert.equal(await database.outbox.count(), 0);
}

async function assertSaleStored() {
  const stored = await database.transactions.get(sale.id);
  assert.equal(stored.priceLevelId, sale.payload.priceLevelId);
  assert.equal(stored.items_json, sale.payload.items_json);
  assert.equal(stored.amountPesewas, sale.payload.amountPesewas);
}

test("unknown kinds: the pull goes past a kind it does not know and stores the known records", async () => {
  // The unknown ones first, between and last.
  const server = serverWith([base, wholesale], [sale]);
  server.push({ shopId: SHOP, things: structuredClone([customer, price]) });
  const result = await pullAll(server, asLaterKinds);

  assert.equal(result.requests.length, 5);
  await assertCursorAtEnd(server, result);
  await assertNotKept();
  const stored = await database.customers.get(customer.id);
  assert.equal(stored.name, customer.changes.name);
  assert.equal(stored.phone, customer.changes.phone);
  assert.equal(stored.priceLevelId, wholesale.id);
  await assertSaleStored();
});

test("unknown fields: editing and pushing a customer again keeps priceLevelId", async () => {
  const server = serverWith([base, wholesale, customer]);
  await pullAll(server);

  setCurrentShopDatabase(database);
  try {
    await updateCustomerProfile({ customerId: customer.id, name: "Ama Owusu", phone: "0209876543" });
  } finally {
    setCurrentShopDatabase(null);
  }
  assert.equal((await database.customers.get(customer.id)).priceLevelId, wholesale.id);

  const pushed = await pushOnce(SHOP, { send: server.send, database });
  assert.equal(pushed.error, undefined);
  assert.equal(pushed.rejected, 0);
  assert.equal(server.thing(customer.id).data.name, "Ama Owusu");
  assert.equal(server.thing(customer.id).data.priceLevelId, wholesale.id);
});

test("unknown fields: sending everything again to a wiped server keeps the price level fields", async () => {
  await pullAll(serverWith([base, wholesale, customer], [sale]));
  const wiped = createFakeServer({ shops: [SHOP] });

  await requeueAll(database);
  const pushed = await pushOnce(SHOP, { send: wiped.send, database });

  assert.equal(pushed.error, undefined);
  assert.equal(pushed.rejected, 0);
  assert.equal(wiped.metrics.restorePushes, 1);
  assert.equal(wiped.thing(customer.id).data.priceLevelId, wholesale.id);
  assert.equal(wiped.event(sale.id).payload.priceLevelId, sale.payload.priceLevelId);
  assert.equal(wiped.event(sale.id).payload.items_json, sale.payload.items_json);
});

test("a shop with only its base level: the level is stored, nothing is queued and the phone still counts as empty", async () => {
  const server = serverWith([base]);
  const result = await pullAll(server);

  assert.deepEqual(result.requests, [0]);
  await assertCursorAtEnd(server, result);
  assert.deepEqual((await database.priceLevels.toArray()).map((level) => [level.id, level.name, level.isBase]), [[base.id, null, true]]);
  assert.equal(await database.outbox.count(), 0);
  assert.equal(await database.syncRejected.count(), 0);
  assert.equal((await countLocalRecords(SHOP)).hasRecords, false);
  // latestSeq is above 0 now, and the next pull does not start over.
  assert.deepEqual((await pullAll(server)).requests, [1]);
});

test("a server reset is still seen when the new server holds only the base level", async () => {
  await saveSyncState(database, { cursor: 500 });
  const server = serverWith([base]);
  const result = await pullAll(server);

  assert.deepEqual(result.requests, [500, 0]);
  await assertCursorAtEnd(server, result);
});
