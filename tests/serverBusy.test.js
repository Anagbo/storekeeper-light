import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { ApiError, login, resetAuthMemory, setApiUrl, setAuthFetch, syncTransport } from "../src/sync/auth.js";
import { createSyncEngine, stopShopSync } from "../src/sync/engine.js";
import { BACKOFF_BASE_MS, resetServerAwake } from "../src/sync/push.js";
import { resendProgress, startResend } from "../src/sync/resend.js";
import { deriveSyncStatus } from "../src/sync/status.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Security audit S-3 (12 Dec 2026): when the server is overloaded, or another push for the shop is
// running, it answers 503 with Retry-After and { error: "busy" }. That is a transient failure: the
// records stay waiting, are retried with the existing backoff and are never counted as refused (never
// in syncRejected, never “Not sent (N)”). The same holds for an unknown error code.

const SHOP = "0193a8c0-0000-7000-8000-0000000000b5";
const NAME = "server-busy-device";
const busy = () => new ApiError(503, "busy", { error: "busy" });
let database;

function manualTimers() {
  let next = 0;
  const pending = new Map();
  const add = (kind) => (fn, ms) => { next += 1; pending.set(next, { kind, fn, ms }); return next; };
  return {
    setTimeout: add("timeout"), setInterval: add("interval"),
    clearTimeout: (id) => pending.delete(id), clearInterval: (id) => pending.delete(id),
    retries: () => [...pending.values()].filter(({ kind }) => kind === "timeout").map(({ ms }) => ms),
    fireTimeouts() { for (const [id, timer] of [...pending]) if (timer.kind === "timeout") { pending.delete(id); timer.fn(); } }
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function sell(amountPesewas = 1200) {
  setCurrentShopDatabase(database);
  try { await recordCashSale({ amountPesewas }); } finally { setCurrentShopDatabase(null); }
}

// One engine whose push and pull can be made busy; `state.down` lists what answers 503.
function busyEngine({ down = {} } = {}) {
  const server = createFakeServer({ shops: [SHOP] });
  const timers = manualTimers();
  const state = { down: { push: false, pull: false, ...down }, pushes: 0, pulls: 0 };
  const transport = {
    async send(body) { state.pushes += 1; if (state.down.push) throw busy(); return server.send(body); },
    async fetchPage(query) { state.pulls += 1; if (state.down.pull) throw busy(); return server.fetchPage(query); }
  };
  const engine = createSyncEngine({ shopId: SHOP, database, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {}, random: () => 1, timers });
  return { engine, server, timers, state };
}

async function retry({ engine, timers }) {
  timers.fireTimeouts();
  await settle();
  await engine.idle();
}

async function nothingRefused(engine) {
  assert.equal(await database.syncRejected.count(), 0, "never in the refused list");
  const chip = deriveSyncStatus({ auth: { state: "signedIn" }, engine: engine.getStatus(), counts: { rejected: await database.syncRejected.count() } });
  assert.equal(chip.rejected, 0, "no “Not sent (N)”");
  assert.notEqual(chip.state, "signedOut", "busy is not a sign-in ending");
}

beforeEach(async () => {
  await Dexie.delete(NAME);
  database = createShopDatabase(SHOP, { name: NAME });
  database.deviceId = "device-busy";
  await database.open();
  resetServerAwake();
});
afterEach(() => {
  stopShopSync();
  database.close();
  resetAuthMemory();
});

test("the HTTP layer turns 503 busy with Retry-After into a 503 busy error, with no refresh and no sign-out", async () => {
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  const paths = [];
  setAuthFetch(async (url) => {
    paths.push(new URL(url).pathname);
    if (url.endsWith("/v1/auth/login")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ accessToken: "a.b.c", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [SHOP], deviceId: "d-1", needsRecoveryCode: false }) };
    }
    return { ok: false, status: 503, headers: new Headers({ "retry-after": "5" }), text: async () => JSON.stringify({ error: "busy" }) };
  });
  await login({ phone: "0241234567", pin: "123456" });
  for (const call of [() => syncTransport.send({ events: [], things: [] }), () => syncTransport.fetchPage({ shopId: SHOP, since: 0, limit: 10 })]) {
    const error = await call().then(() => null, (thrown) => thrown);
    assert.ok(error instanceof ApiError);
    assert.deepEqual([error.status, error.code], [503, "busy"]);
  }
  assert.deepEqual(paths, ["/v1/auth/login", "/v1/sync/push", "/v1/sync/pull"], "no refresh, no logout");
});

test("push: a 503 busy keeps every record waiting, nothing refused, and the backoff retry sends them", async () => {
  await sell(1200);
  await sell(800);
  const run = busyEngine({ down: { push: true } });
  const failed = await run.engine.run("manual");
  assert.equal(failed.error.status, 503);
  assert.equal(await database.outbox.count(), 2, "the records stay waiting");
  for (const row of await database.outbox.toArray()) assert.equal(row.tries, 1);
  await nothingRefused(run.engine);
  assert.deepEqual(run.timers.retries(), [BACKOFF_BASE_MS], "retried with the existing backoff");

  // Still busy on the retry: still waiting, still nothing refused, the wait grows.
  await retry(run);
  assert.equal(await database.outbox.count(), 2);
  await nothingRefused(run.engine);
  assert.equal(run.engine.getStatus().failures, 2);
  assert.ok(run.timers.retries()[0] > BACKOFF_BASE_MS, "the backoff grows");

  run.state.down.push = false;
  await retry(run);
  assert.equal(await database.outbox.count(), 0, "sent once the server is free");
  assert.equal(run.server.eventCount(), 2);
  assert.equal(run.engine.getStatus().failures, 0);
  await nothingRefused(run.engine);
});

test("pull: a 503 busy is retried later; the pull cursor and the records are untouched", async () => {
  await sell(1200);
  const run = busyEngine({ down: { pull: true } });
  const failed = await run.engine.run("manual");
  assert.equal(failed.error.status, 503);
  assert.equal(await database.outbox.count(), 0, "the push went through");
  await nothingRefused(run.engine);
  assert.equal(run.timers.retries().length, 1, "the pull is retried");
  run.state.down.pull = false;
  await retry(run);
  assert.ok(run.state.pulls >= 2, "pulled again");
  assert.equal(run.engine.getStatus().failures, 0);
  await nothingRefused(run.engine);
});

test("resend: a 503 busy keeps the restore queue and is never a restore refusal", async () => {
  await sell(1200);
  const first = busyEngine();
  await first.engine.run("manual");
  assert.equal(await database.outbox.count(), 0);
  first.engine.stop();

  setCurrentShopDatabase(database);
  try { await startResend(database); } finally { setCurrentShopDatabase(null); }
  const queued = await database.outbox.count();
  assert.ok(queued > 0);
  const run = busyEngine({ down: { push: true } });
  const failed = await run.engine.run("resend");
  assert.equal(failed.error.status, 503, "the busy error, not “Some records could not be restored.”");
  assert.equal(await database.outbox.count(), queued, "the restore queue is kept");
  for (const row of await database.outbox.toArray()) assert.equal(row.resend, true);
  await nothingRefused(run.engine);
  assert.equal((await resendProgress(database)).completedAt ?? null, null);
  run.state.down.push = false;
  await retry(run);
  assert.equal(await database.outbox.count(), 0, "restored on the retry");
  await nothingRefused(run.engine);
});

test("an unknown error code (or a 503 page without a code) is handled the same way", async () => {
  await sell(1200);
  for (const error of [new ApiError(500, "something_new", { error: "something_new" }), new ApiError(503, "", null)]) {
    const server = createFakeServer({ shops: [SHOP] });
    const timers = manualTimers();
    const engine = createSyncEngine({ shopId: SHOP, database, transport: { send: async () => { throw error; }, fetchPage: server.fetchPage }, isSignedIn: () => true, isOnline: () => true, prepare: async () => {}, random: () => 1, timers });
    const failed = await engine.run("manual");
    assert.equal(failed.error, error);
    assert.equal(await database.outbox.count(), 1, error.code || "no code");
    await nothingRefused(engine);
    assert.equal(timers.retries().length, 1);
    engine.stop();
  }
});
