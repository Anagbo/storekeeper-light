import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine, noteShopDeviceCount, startShopSync, stopShopSync } from "../src/sync/engine.js";
import { startResend } from "../src/sync/resend.js";
import { PUSH_MAX_WAIT_MS, PULL_VISIBLE_INTERVAL_MS } from "../src/sync/syncPolicy.js";
import { BACKOFF_BASE_MS, readSyncState, resetServerAwake } from "../src/sync/push.js";
import { deriveSyncStatus } from "../src/sync/status.js";
import { createFakeServer, FakeServerError } from "./helpers/fakeServer.js";

// Client sync 2, step 3: the sync engine (one run at a time, push then pull, triggers, backoff).

const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAMES = ["engine-device-a", "engine-device-b"];
let devices = [];

function manualTimers() {
  let next = 0;
  let time = Date.now();
  const pending = new Map();
  const add = (kind) => (fn, ms) => {
    next += 1;
    pending.set(next, { kind, fn, ms, due: time + ms });
    return next;
  };
  return {
    setTimeout: add("timeout"),
    setInterval: add("interval"),
    clearTimeout: (id) => pending.delete(id),
    clearInterval: (id) => pending.delete(id),
    pending: () => [...pending.values()],
    now: () => time,
    async advance(ms, engine) {
      const end = time + ms;
      while (pending.size) {
        const [id, timer] = [...pending].sort((a, b) => a[1].due - b[1].due)[0];
        if (timer.due > end) break;
        time = timer.due;
        if (timer.kind === "interval") timer.due += timer.ms;
        else pending.delete(id);
        timer.fn();
        await engine.idle();
      }
      time = end;
    },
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
  let started;
  const sending = new Promise((resolve) => { started = resolve; });
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const send = async (body) => {
    sends += 1;
    started();
    await gate;
    return server.send(body);
  };
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  const engine = engineFor(a, server, { transport: { send, fetchPage: server.fetchPage } });
  const first = engine.run("manual");
  assert.equal(engine.getStatus().running, false, "prepare first");
  await sending;
  const second = engine.run("online");
  assert.equal(first, second, "the same run");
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

async function openPilot(t, options = {}) {
  const [database] = devices;
  const timers = manualTimers();
  t.mock.method(Date, "now", timers.now);
  const server = createFakeServer({ shops: [SHOP] });
  const target = new EventTarget();
  const page = new EventTarget();
  page.visibilityState = "visible";
  const pulls = [];
  const transport = {
    send: server.send,
    fetchPage(query) {
      pulls.push(query.since);
      return server.fetchPage(query);
    }
  };
  const engine = startShopSync(SHOP, { database, timers, target, page, transport, prepare: async () => {}, isSignedIn: () => true, ...options });
  await engine.idle();
  return {
    database, timers, server, engine, pulls, target, transport,
    sell: () => on(database, () => recordCashSale({ amountPesewas: 1200 })),
    advance: (ms) => timers.advance(ms, engine),
    async visibility(state) {
      page.visibilityState = state;
      page.dispatchEvent(new Event("visibilitychange"));
      await engine.idle();
    }
  };
}

test("ten sales over twenty minutes share two oldest-row deadlines", async (t) => {
  const { sell, advance, server, pulls } = await openPilot(t);
  noteShopDeviceCount(SHOP, 1);
  const minute = 60_000;
  assert.equal(PUSH_MAX_WAIT_MS, 15 * minute);
  for (let i = 0; i < 8; i++) {
    await sell();
    await advance(i === 7 ? minute - 1 : 2 * minute);
  }
  assert.equal(server.metrics.pushes, 0);
  await advance(1);
  assert.deepEqual([server.metrics.pushes, server.eventCount()], [1, 8]);
  await advance(minute);
  await sell();
  await advance(4 * minute);
  await sell();
  await advance(11 * minute - 1);
  assert.equal(server.metrics.pushes, 1);
  await advance(1);
  assert.deepEqual([server.metrics.pushes, server.eventCount(), pulls.length], [2, 10, 3]);
});

test("reload honors the stored oldest timestamp", async (t) => {
  const [database] = devices;
  await on(database, () => recordCashSale({ amountPesewas: 1200 }));
  const createdAt = Date.now() - 13 * 60_000;
  await database.outbox.toCollection().modify({ createdAt });
  const { advance, server } = await openPilot(t);
  const remaining = createdAt + PUSH_MAX_WAIT_MS - Date.now();
  assert.equal(server.metrics.pushes, 0);
  await advance(remaining - 1);
  assert.equal(server.metrics.pushes, 0);
  await advance(1);
  assert.equal(server.metrics.pushes, 1);
});

test("hiding flushes once and leaves no timers, including after a failed hide flush", async (t) => {
  const { sell, advance, visibility, target, engine, timers, server, pulls, transport } = await openPilot(t);
  await sell();
  await visibility("hidden");
  target.dispatchEvent(new Event("pagehide"));
  await engine.idle();
  assert.deepEqual([server.metrics.pushes, pulls.length], [1, 2]);
  assert.equal(timers.pending().length, 0);
  await advance(60 * 60_000);
  assert.deepEqual([server.metrics.pushes, pulls.length], [1, 2]);
  await visibility("visible");
  await sell();
  const send = transport.send;
  let attempts = 0;
  transport.send = async () => { attempts++; throw new TypeError("offline"); };
  target.dispatchEvent(new Event("pagehide"));
  await engine.idle();
  assert.equal(timers.pending().length, 0);
  await advance(60_000);
  assert.equal(attempts, 1);
  transport.send = send;
  await visibility("visible");
  assert.equal(server.metrics.pushes, 2, "resume the failed flush without waiting for the window");
});

test("retrying a failed post-push pull leaves newly queued sales in their own window", async (t) => {
  const { engine, sell, transport, timers, server } = await openPilot(t);
  await sell();
  const fetchPage = transport.fetchPage;
  transport.fetchPage = async () => { throw new TypeError("offline"); };
  assert.ok((await engine.run("ownerView")).error);
  await sell();
  transport.fetchPage = fetchPage;
  await timers.advance(BACKOFF_BASE_MS, engine);
  assert.equal(engine.getStatus().failures, 0);
  assert.equal(server.eventCount(), 1);
  await timers.advance(PUSH_MAX_WAIT_MS, engine);
  assert.equal(server.eventCount(), 2);
});

test("one known device skips an hour of interval pulls; two or unknown pull only while visible", async (t) => {
  const { advance, visibility, pulls, server, timers } = await openPilot(t);
  assert.equal(PULL_VISIBLE_INTERVAL_MS, 10 * 60_000);
  await advance(PULL_VISIBLE_INTERVAL_MS);
  assert.equal(pulls.length, 2, "unknown count");
  noteShopDeviceCount(SHOP, 0);
  assert.equal(timers.pending().length, 0, "no active devices");
  noteShopDeviceCount(SHOP, 1);
  await advance(60 * 60_000);
  assert.equal(pulls.length, 2);
  noteShopDeviceCount(SHOP, 2);
  await advance(2 * PULL_VISIBLE_INTERVAL_MS);
  assert.equal(pulls.length, 4);
  await visibility("hidden");
  assert.equal(timers.pending().length, 0);
  await advance(60 * 60_000);
  assert.equal(pulls.length, 4);
  await visibility("visible");
  assert.equal(pulls.length, 5);
  await advance(PULL_VISIBLE_INTERVAL_MS);
  assert.deepEqual([pulls.length, server.metrics.pushes], [6, 0]);
});

test("resend bypasses the window after resetting the pull cursor", async (t) => {
  const { database, sell, engine, pulls, server } = await openPilot(t);
  await sell();
  await engine.run("ownerView");
  assert.equal(server.eventCount(), 1);
  await engine.run("ownerView");
  assert.equal(pulls.length, 2, "opening an owner view again with an empty outbox stays local");
  await startResend(database);
  await engine.idle();
  assert.equal(server.metrics.restorePushes, 1);
  assert.equal(pulls.at(-1), 0);
  assert.equal(await database.outbox.count(), 0);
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

// A 403: one refresh, one more try, then this shop stops until a sign-in. `refuse()` says whether the
// stub server still answers 403.
async function refusedEngine(refuse, extra = {}) {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  const seen = { sends: 0, refreshes: 0 };
  const send = async (body) => {
    seen.sends += 1;
    if (refuse(seen)) throw new FakeServerError(403, { error: "forbidden" });
    return server.send(body);
  };
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  const engine = engineFor(a, server, { timers, transport: { send, fetchPage: server.fetchPage }, refreshSession: async () => { seen.refreshes += 1; }, ...extra });
  return { a, server, timers, seen, engine };
}
const chipState = (engine) => deriveSyncStatus({ auth: { state: "signedIn" }, engine: engine.getStatus() }).state;

test("engine: a 403 that stays stops this shop after one refresh, shows Sign in to sync and deletes nothing", async () => {
  let refusing = true;
  const { a, server, timers, seen, engine } = await refusedEngine(() => refusing);
  assert.equal((await engine.run()).error.status, 403);
  assert.deepEqual(seen, { sends: 2, refreshes: 1 });
  assert.equal(chipState(engine), "signedOut");
  assert.equal(timers.pending().length, 0, "no retry");
  assert.deepEqual(await engine.run("interval"), { skipped: "refused" });
  assert.deepEqual(seen, { sends: 2, refreshes: 1 }, "nothing more is sent");
  assert.deepEqual([await a.transactions.count(), await a.outbox.count(), await a.syncRejected.count()], [1, 1, 0]);
  refusing = false;
  assert.deepEqual(await engine.run("signIn"), { ok: true }, "a sign-in starts it again");
  assert.equal(server.eventCount(), 1);
  assert.equal(chipState(engine), "idle");
});

test("engine: a 403 that the refresh fixes goes on as usual", async () => {
  const { seen, engine, server } = await refusedEngine(({ refreshes }) => refreshes === 0);
  assert.deepEqual(await engine.run(), { ok: true });
  assert.deepEqual(seen, { sends: 2, refreshes: 1 });
  assert.equal(server.eventCount(), 1);
});

test("engine: when the refreshed shops list no longer has the shop, it stops without another try", async () => {
  let listed = true;
  const { seen, engine } = await refusedEngine(() => true, { isSignedIn: () => listed, refreshSession: async () => { listed = false; } });
  await engine.run();
  assert.equal(seen.sends, 1);
  assert.equal(chipState(engine), "signedOut");
});

test("engine: a 403 on pull is handled too; no connection during the refresh is retried later", async () => {
  const [a] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  const fetchPage = async () => { throw new FakeServerError(403, { error: "forbidden" }); };
  let offline = true;
  const refreshSession = async () => { if (offline) throw new TypeError("Failed to fetch"); };
  const engine = engineFor(a, server, { timers, transport: { send: server.send, fetchPage }, refreshSession });
  await engine.run();
  assert.equal(timers.pending().length, 1, "tried again later");
  assert.equal(chipState(engine), "idle");
  offline = false;
  timers.fire("timeout");
  await settle();
  await engine.idle();
  assert.equal(chipState(engine), "signedOut");
});

test("engine: start pulls, reconnect and sign-in flush queued sales, empty reconnect stays quiet", async () => {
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
  let online = true;
  const engine = startShopSync(SHOP, { target, timers, database: a, transport, isSignedIn: () => signedIn, isOnline: () => online, prepare: async () => {} });
  await settle();
  await engine.idle();
  assert.equal(runs, 1, "app start");
  online = false;
  target.dispatchEvent(new Event("offline"));
  await on(a, () => recordCashSale({ amountPesewas: 1200 }));
  online = true;
  target.dispatchEvent(new Event("online"));
  await settle();
  await engine.idle();
  assert.deepEqual([runs, server.eventCount()], [2, 1], "reconnect flushes immediately and pulls");
  target.dispatchEvent(new Event("online"));
  await engine.idle();
  assert.equal(runs, 2, "no pending work on reconnect");
  // Sign-in: the auth state turns signedIn.
  signedIn = false;
  await on(a, () => recordCashSale({ amountPesewas: 900 }));
  await appDb.meta.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  setAuthFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ accessToken: "a.b.c", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [SHOP], deviceId: "d-1", needsRecoveryCode: false }) }));
  signedIn = true;
  await login({ phone: "0241234567", pin: "123456" });
  await settle();
  await engine.idle();
  assert.deepEqual([runs, server.eventCount()], [3, 2], "a sign-in runs push then pull");
  stopShopSync();
  timers.fire("interval");
  assert.equal(timers.pending().length, 0, "stopping clears every trigger");
  resetAuthMemory();
});
