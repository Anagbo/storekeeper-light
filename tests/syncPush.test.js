import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { addEvent, addThing, requeueRejected, updateThing } from "../src/db/envelope.js";
import {
  BACKOFF_MAX_MS, FIRST_REQUEST_TIMEOUT_MS, PUSH_MAX_BYTES, PUSH_MAX_RECORDS, REQUEST_TIMEOUT_MS,
  backoffDelayMs, pushOnce, readSyncState, requestTimeoutMs, resetServerAwake
} from "../src/sync/push.js";

// Client sync 1, step 5: pushOnce with a stub transport (the fake server scenarios are in
// tests/syncFakeServer.test.js).

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
  resetServerAwake();
});
after(() => db.close());

const acceptAll = (calls) => async (body, options) => {
  calls.push({ body, options });
  return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [], cursor: 999 };
};

async function addReminders(count, extra = {}) {
  for (let index = 0; index < count; index += 1) {
    await addEvent(db.reminders, { customerId: "c-1", customerName: "Ama", channel: "whatsapp", createdAt: 1_796_000_000_000 + index, ...extra });
  }
}

test("backoff: doubles from 5 seconds and stops at 15 minutes; random spreads it down to half", () => {
  assert.equal(backoffDelayMs(0), 0);
  assert.equal(backoffDelayMs(1), 5_000);
  assert.equal(backoffDelayMs(2), 10_000);
  assert.equal(backoffDelayMs(5), 80_000);
  assert.equal(backoffDelayMs(9), BACKOFF_MAX_MS);
  assert.equal(backoffDelayMs(500), BACKOFF_MAX_MS);
  assert.equal(BACKOFF_MAX_MS, 15 * 60_000);
  assert.equal(backoffDelayMs(2, 0), 5_000);
});

test("push: the body has deviceId, batchId and shopId; the first request waits 90 seconds, later ones 30", async () => {
  const meta = await getMeta();
  await addReminders(1);
  const calls = [];
  assert.equal(requestTimeoutMs(), FIRST_REQUEST_TIMEOUT_MS);
  assert.equal(FIRST_REQUEST_TIMEOUT_MS, 90_000);
  const result = await pushOnce(meta.shopId, { send: acceptAll(calls) });
  assert.deepEqual(result, { sent: 1, accepted: 1, rejected: 0, remaining: 0 });
  const [{ body, options }] = calls;
  assert.deepEqual(Object.keys(body).sort(), ["batchId", "deviceId", "events", "shopId", "things"]);
  assert.equal(body.deviceId, meta.deviceId);
  assert.equal(body.shopId, meta.shopId);
  assert.equal(body.events[0].type, "reminder");
  assert.equal(options.timeoutMs, FIRST_REQUEST_TIMEOUT_MS);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(requestTimeoutMs(), REQUEST_TIMEOUT_MS);
});

test("push: a server that never answers times out after 90 seconds; the rows stay with the error", async () => {
  const meta = await getMeta();
  await addReminders(1);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let signal;
    const pending = pushOnce(meta.shopId, { send: (_body, options) => { signal = options.signal; return new Promise(() => {}); } });
    while (!signal) await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(FIRST_REQUEST_TIMEOUT_MS - 1);
    assert.equal(signal.aborted, false);
    mock.timers.tick(1);
    const result = await pending;
    assert.equal(result.error.name, "SyncTimeoutError");
    assert.equal(signal.aborted, true);
  } finally {
    mock.timers.reset();
  }
  const [row] = await db.outbox.toArray();
  assert.equal(row.tries, 1);
  assert.match(row.lastError, /90 seconds/);
  assert.equal(requestTimeoutMs(), FIRST_REQUEST_TIMEOUT_MS, "still asleep: the next try waits long again");
});

test("push: never stores the push reply's cursor as the pull cursor", async () => {
  const meta = await getMeta();
  await addReminders(2);
  await pushOnce(meta.shopId, { send: acceptAll([]), now: () => 1_796_000_100_000 });
  const state = await readSyncState();
  assert.equal(state.cursor, 0, "pull cursor untouched");
  assert.equal(state.lastPushCursor, 999);
  assert.equal(state.lastPushAt, 1_796_000_100_000);
  assert.equal(state.status, "idle");
});

test("push: at most 200 records per batch; the rest go in the next push", async () => {
  const meta = await getMeta();
  await addReminders(PUSH_MAX_RECORDS + 30);
  const calls = [];
  const first = await pushOnce(meta.shopId, { send: acceptAll(calls) });
  assert.equal(first.sent, PUSH_MAX_RECORDS);
  assert.equal(first.remaining, 30);
  const second = await pushOnce(meta.shopId, { send: acceptAll(calls) });
  assert.equal(second.sent, 30);
  assert.equal(second.remaining, 0);
  assert.equal(calls[0].body.events.length, PUSH_MAX_RECORDS);
});

test("push: at most 256 KB per batch", async () => {
  const meta = await getMeta();
  await addReminders(12, { note: "x".repeat(30_000) });
  const calls = [];
  await pushOnce(meta.shopId, { send: acceptAll(calls) });
  const size = new TextEncoder().encode(JSON.stringify(calls[0].body)).length;
  assert.ok(size <= PUSH_MAX_BYTES, `${size} bytes`);
  assert.ok(calls[0].body.events.length < 12);
  assert.equal(await db.outbox.count(), 12 - calls[0].body.events.length);
});

test("push: two edits of one thing go once, each field with its own time; a row made during the send stays", async () => {
  const meta = await getMeta();
  const id = await addThing(db.customers, { name: "Ama", phone: "", createdAt: 1_796_000_000_000 });
  await updateThing(db.customers, id, { phone: "0241234567", updatedAt: 1_796_000_060_000 });
  const calls = [];
  const send = async (body, options) => {
    await updateThing(db.customers, id, { name: "Ama Mensah", updatedAt: 1_796_000_120_000 });
    return acceptAll(calls)(body, options);
  };
  await pushOnce(meta.shopId, { send });
  const { things } = calls[0].body;
  assert.deepEqual(things.map((change) => [change.at, Object.keys(change.changes).sort()]), [
    [1_796_000_000_000, ["createdAt", "deletedAt", "name"]],
    [1_796_000_060_000, ["phone"]]
  ]);
  const rows = await db.outbox.toArray();
  assert.deepEqual(rows.map((row) => row.fields), [["name"]], "the edit made while sending is still queued");
});

test("push: rejected records are kept in syncRejected with the reason and leave the outbox; unanswered ones are retried", async () => {
  const meta = await getMeta();
  await addReminders(3);
  const ids = (await db.outbox.orderBy("opId").toArray()).map((row) => row.recordId);
  const result = await pushOnce(meta.shopId, {
    send: async () => ({ acceptedIds: [ids[0]], rejected: [{ id: ids[1], reason: "future_time" }], cursor: 5 }),
    now: () => 1_796_000_200_000
  });
  assert.deepEqual(result, { sent: 3, accepted: 1, rejected: 1, remaining: 1 });
  const [rejected] = await db.syncRejected.toArray();
  assert.deepEqual({ ...rejected, id: undefined }, { id: undefined, recordId: ids[1], table: "reminders", reason: "future_time", at: 1_796_000_200_000 });
  const [left] = await db.outbox.toArray();
  assert.equal(left.recordId, ids[2]);
  assert.equal(left.tries, 1);
  assert.equal(left.lastError, "not_acknowledged");
});

// A2 item 1: Not sent (79) Try again puts the SAME record back; the next push sends it under its id.
test("push: a re-queued refused record keeps its id and goes out in the next push; accepted clears its refusal", async () => {
  const meta = await getMeta();
  await addReminders(1);
  const [{ recordId }] = await db.outbox.toArray();
  await pushOnce(meta.shopId, { send: async () => ({ acceptedIds: [], rejected: [{ id: recordId, reason: "dev_forced_rejection" }], cursor: 1 }) });
  const [refusal] = await db.syncRejected.toArray();
  assert.equal(await db.outbox.count(), 0);
  assert.equal(await requeueRejected(db, refusal), true);
  assert.deepEqual((await db.outbox.toArray()).map((row) => [row.recordId, row.table, row.kind]), [[recordId, "reminders", "event"]]);
  assert.equal(await db.syncRejected.count(), 1, "the card stays until the server answers");
  const calls = [];
  await pushOnce(meta.shopId, { send: acceptAll(calls) });
  assert.deepEqual(calls[0].body.events.map((event) => event.id), [recordId]);
  assert.equal(await db.syncRejected.count(), 0);
  assert.equal(await db.outbox.count(), 0);
});

test("push: a signature conflict note is not cleared when the record is accepted", async () => {
  const meta = await getMeta();
  await addReminders(1);
  const [{ recordId }] = await db.outbox.toArray();
  await db.syncRejected.add({ recordId, table: "reminders", reason: "conflict", at: 1 });
  await pushOnce(meta.shopId, { send: acceptAll([]) });
  assert.deepEqual((await db.syncRejected.toArray()).map((row) => row.reason), ["conflict"]);
});

test("push: an empty outbox sends nothing; another shop's id is refused", async () => {
  const meta = await getMeta();
  const calls = [];
  assert.deepEqual(await pushOnce(meta.shopId, { send: acceptAll(calls) }), { sent: 0, accepted: 0, rejected: 0, remaining: 0 });
  assert.equal(calls.length, 0);
  await assert.rejects(pushOnce("another-shop", { send: acceptAll(calls) }), /not the one open/);
});
