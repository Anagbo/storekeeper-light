import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine, PERIODIC_SYNC_MS, SAVE_DEBOUNCE_MS, startShopSync, stopShopSync } from "../src/sync/engine.js";
import { BACKOFF_BASE_MS, readSyncState, resetServerAwake } from "../src/sync/push.js";
import { createFakeServer, FakeServerError } from "./helpers/fakeServer.js";

// Client sync 2, step 3: the sync engine (one run at a time, push then pull, triggers, backoff).

const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAMES = ["engine-device-a", "engine-device-b"];
let devices = [];

function manualTimers() {
  let next = 0;
  const pending = new Map();
  const add = (kind) => (fn, ms) => {
    next += 1;
    pending.set(next, { kind, fn, ms });
    return next;
  };
  return {
    setTimeout: add("timeout"),
    setInterval: add("interval"),
    clearTimeout: (id) => pending.delete(id),
    clearInterval: (id) => pending.delete(id),
    pending: () => [...pending.values()],
    // Fires every timer of `kind` (a timeout once).
    fire(kind) {
      for (const [id, timer] of [...pending]) {
        if (timer.kind !== kind) continue;
        if (kind === "timeout") pending.delete(id);
        timer.fn();
      }
    }
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

function engineFor(database, server, extra = {}) {
  return createSyncEngine({
    shopId: SHOP,
    database,
    transport: { send: server.send, fetchPage: server.fetchPage },
    isSignedIn: () => true,
    isOnline: () => true,
    prepare: async () => {},
    random: () => 1,
    timers: manualTimers(),
    ...extra
  });
}

beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  devices = NAMES.map((name, index) => {
    const database = createShopDatabase(SHOP, { name });
    database.deviceId = `device-${index}`;
    return database;
  });
  for (const database of devices) await database.open();
  resetServerAwake();
});
afterEach(() => {
  stopShopSync();
  devices.forEach((database) => database.close());
});

test("engine: a run pushes the outbox, then pulls what other devices sent", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  await on(b, () => recordCashSale({ amountPesewas: 800 }));
  assert.deepEqual(await engineFor(a, server).run(), { ok: true });
  assert.deepEqual(await engineFor(b, server).run(), { ok: true });
  assert.equal(await a.outbox.count(), 0);
  assert.equal(await b.transactions.count(), 2);
  assert.equal((await readSyncState(b)).cursor, server.cursor(SHOP));
});

test("engine: one run at a time; a trigger during a run asks for one more run after it", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  let sends = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const send = async (body) => {
    sends += 1;
    await gate;
    return server.send(body);
  };
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  const engine = engineFor(a, server, { transport: { send, fetchPage: server.fetchPage } });
  const first = engine.run("start");
  const second = engine.run("online");
  assert.equal(first, second, "the same run");
  assert.equal(engine.getStatus().running, false, "prepare first");
  await settle();
  await settle();
  release();
  await first;
  await settle();
  await engine.idle();
  assert.equal(sends, 1, "the run after found nothing to send");
  assert.equal(server.eventCount(), 1);
});

test("engine: signed out or offline waits quietly and sends nothing", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  const signedOut = engineFor(a, server, { isSignedIn: () => false });
  assert.deepEqual(await signedOut.run(), { skipped: "signedOut" });
  assert.equal(signedOut.getStatus().waitingFor, "signIn");
  const offline = engineFor(a, server, { isOnline: () => false });
  assert.deepEqual(await offline.run(), { skipped: "offline" });
  assert.equal(offline.getStatus().waitingFor, "online");
  assert.equal(server.eventCount(), 0);
  assert.equal(await a.outbox.count(), 1);
});

test("engine: saves are debounced into one run 5 to 10 seconds later", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  const engine = engineFor(a, server, { timers });
  assert.ok(SAVE_DEBOUNCE_MS >= 5_000 && SAVE_DEBOUNCE_MS <= 10_000);
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  engine.saved();
  engine.saved();
  engine.saved();
  assert.deepEqual(timers.pending().map(({ kind, ms }) => [kind, ms]), [["timeout", SAVE_DEBOUNCE_MS]]);
  timers.fire("timeout");
  await settle();
  await engine.idle();
  assert.equal(server.eventCount(), 1);
});

test("engine: a sleeping server is retried with backoff; the retry sends the rows", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  let down = true;
  const send = async (body) => {
    if (down) throw new FakeServerError(503, { error: "unavailable" });
    return server.send(body);
  };
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  const engine = engineFor(a, server, { timers, transport: { send, fetchPage: server.fetchPage } });
  const failed = await engine.run();
  assert.equal(failed.error.status, 503);
  assert.equal(engine.getStatus().failures, 1);
  assert.deepEqual(timers.pending().map(({ ms }) => ms), [BACKOFF_BASE_MS]);
  down = false;
  timers.fire("timeout");
  await settle();
  await engine.idle();
  assert.equal(server.eventCount(), 1);
  assert.equal(engine.getStatus().failures, 0);
  assert.ok(engine.getStatus().lastSyncedAt);
});

test("engine: startShopSync runs at start, on a save, coming online, every 5 minutes and on sign-in", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  const target = new EventTarget();
  let runs = 0;
  let signedIn = true;
  const transport = {
    send: server.send,
    fetchPage: async (query) => {
      runs += 1;
      return server.fetchPage(query);
    }
  };
  const engine = startShopSync(SHOP, { target, timers, database: a, transport, isSignedIn: () => signedIn, isOnline: () => true, prepare: async () => {} });
  await settle();
  await engine.idle();
  assert.equal(runs, 1, "app start");
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  timers.fire("timeout");
  await settle();
  await engine.idle();
  assert.equal(runs, 2, "a save");
  assert.equal(server.eventCount(), 1);
  target.dispatchEvent(new Event("online"));
  await settle();
  await engine.idle();
  assert.equal(runs, 3, "coming online");
  assert.ok(timers.pending().some(({ kind, ms }) => kind === "interval" && ms === PERIODIC_SYNC_MS));
  timers.fire("interval");
  await settle();
  await engine.idle();
  assert.equal(runs, 4, "every 5 minutes");
  // Sign-in: the auth state turns signedIn.
  signedIn = false;
  await appDb.meta.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  setAuthFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ accessToken: "a.b.c", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [SHOP], deviceId: "d-1", needsRecoveryCode: false }) }));
  signedIn = true;
  await login({ phone: "0241234567", pin: "123456" });
  await settle();
  await engine.idle();
  assert.equal(runs, 5, "a sign-in runs push then pull");
  stopShopSync();
  timers.fire("interval");
  assert.equal(timers.pending().length, 0, "stopping clears every trigger");
  resetAuthMemory();
});
