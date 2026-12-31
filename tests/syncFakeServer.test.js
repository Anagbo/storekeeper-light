import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { forgetMetaCache, getMeta } from "../src/db/meta.js";
import { addEvent } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { pushOnce, readSyncState, resetServerAwake } from "../src/sync/push.js";
import { toWire } from "../src/sync/wire.js";
import { createFakeServer, DAY_MS, FakeServerError } from "./helpers/fakeServer.js";

// Client sync 1, step 6: the fake server follows the contract fixtures, and the client's push works
// against it: queue, push, partial reject, retry after a failure, a restart in the middle of a push,
// and a phone clock a week ahead.

const DIR = "tests/fixtures/contract";
const read = (path) => JSON.parse(readFileSync(`${DIR}/${path}`, "utf8"));
const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
// Just after the fixtures' times (30 Nov 2026).
const FIXTURE_NOW = 1_796_040_000_000;

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
  resetServerAwake();
});
after(() => db.close());

function permutations(list) {
  if (list.length <= 1) return [list];
  return list.flatMap((item, index) => permutations([...list.slice(0, index), ...list.slice(index + 1)]).map((rest) => [item, ...rest]));
}

// --- The fake server against the fixtures ---

test("fake server: every event and thing fixture is accepted, and a repeat is harmless", () => {
  const names = readdirSync(`${DIR}/events`);
  // The backend's two return fixtures have the ids of its two price level sales: they go to a server of their own.
  const returns = names.filter((name) => name.startsWith("transaction-return"));
  assert.equal(returns.length, 2);
  const allThings = readdirSync(`${DIR}/things`).map((name) => read(`things/${name}`));
  for (const [files, things] of [[names.filter((name) => !returns.includes(name)), allThings], [returns, []]]) {
    const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
    const events = files.map((name) => read(`events/${name}`));
    const batch = { deviceId: "d", batchId: "b", shopId: SHOP, events, things };
    const first = server.push(structuredClone(batch));
    assert.deepEqual(first.rejected, []);
    assert.equal(first.acceptedIds.length, events.length + things.length);
    const cursor = server.cursor(SHOP);
    const again = server.push(structuredClone(batch));
    assert.deepEqual(again.rejected, []);
    assert.equal(server.cursor(SHOP), cursor, "a repeated batch adds no seq");
    assert.equal(server.eventCount(), events.length);
  }
});

test("fake server: merge of two devices gives the fixture's result in every push order", () => {
  const fixture = read("batches/merge-two-devices-product.json");
  for (const order of permutations(fixture.changes)) {
    const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
    for (const step of order) {
      const reply = server.push({ shopId: SHOP, events: [], things: [{ id: fixture.id, shopId: SHOP, kind: fixture.kind, ...step }] });
      assert.deepEqual(reply.rejected, []);
    }
    const held = server.thing(fixture.id);
    assert.deepEqual({ data: held.data, updatedAt: held.updatedAt, deletedAt: held.deletedAt }, fixture.expected);
  }
});

test("fake server: a tombstone beats an older update, also an explicit deletedAt null", () => {
  const fixture = read("batches/tombstone-vs-older-update.json");
  for (const order of permutations(fixture.changes)) {
    const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
    for (const step of order) server.push({ shopId: SHOP, things: [{ id: fixture.id, shopId: SHOP, kind: fixture.kind, ...step }] });
    const held = server.thing(fixture.id);
    assert.deepEqual({ data: held.data, updatedAt: held.updatedAt, deletedAt: held.deletedAt }, fixture.expected);
  }
});

test("fake server: cache fields are stripped and counted, the record is accepted", () => {
  const fixture = read("batches/cache-fields.json");
  const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
  const reply = server.push(structuredClone(fixture));
  assert.deepEqual(reply.rejected, []);
  for (const [id, data] of Object.entries(fixture.expectedData)) assert.deepEqual(server.thing(id).data, data);
  assert.equal(server.metrics.strippedCacheFields, 10);
});

test("fake server: device-only fields are stripped and counted; a signature with strokes or an image is invalid", () => {
  const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
  const signature = read("events/signature.json");
  const customer = read("things/customer.json");
  const sale = read("events/transaction.json");
  const reply = server.push({
    shopId: SHOP,
    events: [
      { ...signature, id: "s-strokes", payload: { ...signature.payload, strokes: [[[1, 2]]] } },
      { ...signature, id: "s-image", payload: { ...signature.payload, imagePng: "data:image/png;base64,AA" } },
      { ...sale, payload: { ...sale.payload, debtAfter: { ghanaCardNumber: "GHA-1" } } }
    ],
    things: [{ ...customer, changes: { ...customer.changes, ghana_card_number: "GHA-1" } }]
  });
  assert.deepEqual(reply.rejected, [{ id: "s-strokes", reason: "invalid" }, { id: "s-image", reason: "invalid" }]);
  assert.deepEqual(server.event(sale.id).payload.debtAfter, {});
  assert.equal("ghana_card_number" in server.thing(customer.id).data, false);
  assert.equal(server.metrics.strippedCacheFields, 2);
});

test("fake server: a debt collection's payment counts toward the balance, its income does not", () => {
  const fixture = read("batches/debt-collection.json");
  const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
  assert.deepEqual(server.push(structuredClone(fixture)).rejected, []);
  const change = fixture.events.map((event) => server.event(event.id).payload.signedAmountPesewas ?? 0).reduce((sum, value) => sum + value, 0);
  assert.equal(change, fixture.expectedBalanceChangePesewas);
});

test("fake server: rejects bad times, money, items_json, types, a changed event and another shop's record", () => {
  const server = createFakeServer({ now: () => FIXTURE_NOW, shops: [SHOP] });
  const sale = read("events/transaction.json");
  const variant = (id, change) => ({ ...structuredClone(sale), id, ...change });
  const reply = server.push({
    shopId: SHOP,
    events: [
      sale,
      variant("e-future", { createdAt: FIXTURE_NOW + DAY_MS + 1 }),
      variant("e-iso", { createdAt: "2026-11-30T10:00:00Z" }),
      variant("e-seconds", { createdAt: 1_796_025_600 }),
      variant("e-money", { payload: { ...sale.payload, amountPesewas: 33.5 } }),
      variant("e-line-money", { payload: { ...sale.payload, items_json: "[{\"total_amount\":1.5}]" } }),
      variant("e-items", { payload: { ...sale.payload, items_json: [] } }),
      variant("e-type", { type: "gift" }),
      variant("e-shop", { shopId: "other" }),
      { ...structuredClone(sale), payload: { ...sale.payload, note: "changed" } }
    ],
    things: [{ ...read("things/product.json"), id: "t-kind", kind: "car" }]
  });
  assert.deepEqual(reply.acceptedIds, [sale.id]);
  assert.deepEqual(Object.fromEntries(reply.rejected.map(({ id, reason }) => [id, reason])), {
    "e-future": "future_time", "e-iso": "invalid", "e-seconds": "invalid", "e-money": "non_integer_money",
    "e-line-money": "non_integer_money", "e-items": "invalid", "e-type": "unknown_type", "e-shop": "shop_mismatch",
    [sale.id]: "conflict", "t-kind": "unknown_kind"
  });
  assert.throws(() => server.push({ shopId: "never-registered", events: [], things: [] }), (error) => error.status === 404 && error.body.error === "shop_not_registered");
});

// --- The client against the fake server ---

async function serverFor() {
  const meta = await getMeta();
  return { meta, server: createFakeServer({ shops: [meta.shopId] }) };
}

test("client: writes are queued, pushed, stored on the server as toWire says, and leave the outbox", async () => {
  const { meta, server } = await serverFor();
  const milo = await createProduct({ name: "Milo", price: "12" });
  await recordCashSale({ amountPesewas: 1200 });
  const { debtId } = await recordCreditSale({ name: "Ama", amountPesewas: 5000 });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }] });
  const queued = await db.outbox.count();
  assert.ok(queued >= 6);
  const result = await pushOnce(meta.shopId, { send: server.send });
  assert.equal(result.rejected, 0);
  assert.equal(result.remaining, 0);
  assert.equal(await db.outbox.count(), 0);
  for (const sale of await db.transactions.toArray()) assert.deepEqual(server.event(sale.id), toWire("transactions", sale)[0]);
  const held = server.thing(milo.id);
  assert.equal(held.data.name, "Milo");
  assert.equal(held.data.defaultPricePesewas, 1200);
  assert.equal("onHandMilli" in held.data, false);
  // An edit later sends only the changed field, with its time.
  await updateProduct(milo.id, { name: "Milo tin", price: "12" });
  await pushOnce(meta.shopId, { send: server.send });
  assert.equal(server.thing(milo.id).data.name, "Milo tin");
  assert.equal(server.thing(milo.id).fieldClock.name.t, (await db.products.get(milo.id)).updatedAt);
  assert.equal((await readSyncState()).cursor, 0, "the pull cursor never moves on a push");
});

test("client: a partial reject keeps the good records and shows the bad one with its reason", async () => {
  const { meta, server } = await serverFor();
  await recordCashSale({ amountPesewas: 1500 });
  await addEvent(db.payments, { customerId: "c-1", amountPesewas: 10.5, signedAmountPesewas: -10.5, paymentMethod: "cash" });
  const result = await pushOnce(meta.shopId, { send: server.send });
  assert.equal(result.accepted, 1);
  assert.equal(result.rejected, 1);
  assert.equal(await db.outbox.count(), 0, "nothing is retried forever");
  const [rejected] = await db.syncRejected.toArray();
  assert.equal(rejected.table, "payments");
  assert.equal(rejected.reason, "non_integer_money");
  assert.equal(server.eventCount(), 1);
});

test("client: a failed push keeps every row with tries and the error, and the retry sends them", async () => {
  const { meta, server } = await serverFor();
  await recordCashSale({ amountPesewas: 1500 });
  let down = true;
  const send = async (body) => {
    if (down) throw new FakeServerError(503, { error: "unavailable" });
    return server.send(body);
  };
  const failed = await pushOnce(meta.shopId, { send });
  assert.equal(failed.error.status, 503);
  const [row] = await db.outbox.toArray();
  assert.equal(row.tries, 1);
  assert.match(row.lastError, /503/);
  assert.equal((await readSyncState()).status, "error");
  down = false;
  const retried = await pushOnce(meta.shopId, { send });
  assert.equal(retried.accepted, 1);
  assert.equal(await db.outbox.count(), 0);
  assert.equal(server.eventCount(), 1);
  assert.equal((await readSyncState()).status, "idle");
});

test("client: a restart in the middle of a push (the server kept the batch, the reply was lost) sends it again harmlessly", async () => {
  const { meta, server } = await serverFor();
  const milo = await createProduct({ name: "Milo", price: "12" });
  await recordCashSale({ amountPesewas: 1500 });
  const lostReply = async (body) => {
    await server.send(body);
    throw new Error("The app closed before the reply.");
  };
  await pushOnce(meta.shopId, { send: lostReply });
  const cursor = server.cursor(meta.shopId);
  // The restart: the database is closed and opened again, as after a reload.
  db.close();
  forgetMetaCache();
  await db.open();
  resetServerAwake();
  assert.equal(await db.outbox.count(), 2, "the rows survived the restart");
  const result = await pushOnce(meta.shopId, { send: server.send });
  assert.equal(result.accepted, 2);
  assert.equal(result.rejected, 0);
  assert.equal(await db.outbox.count(), 0);
  assert.equal(server.eventCount(), 1);
  assert.equal(server.thingCount(), 1);
  assert.equal(server.cursor(meta.shopId), cursor, "the repeat added nothing");
  assert.equal(server.thing(milo.id).data.name, "Milo");
});

test("client: a phone clock a week ahead is rejected (future_time) and stays visible in syncRejected", async () => {
  const { meta, server } = await serverFor();
  const weekAhead = Date.now() + 7 * DAY_MS;
  const sale = await recordCashSale({ amountPesewas: 1500, now: weekAhead });
  await recordCashSale({ amountPesewas: 700 });
  const result = await pushOnce(meta.shopId, { send: server.send });
  assert.equal(result.rejected, 1);
  assert.equal(result.accepted, 1);
  const rejected = await db.syncRejected.where("recordId").equals(sale.id).toArray();
  assert.deepEqual(rejected.map(({ table, reason }) => ({ table, reason })), [{ table: "transactions", reason: "future_time" }]);
  assert.ok(await db.transactions.get(sale.id), "the sale itself stays on the phone");
  assert.equal(server.event(sale.id), null);
});
