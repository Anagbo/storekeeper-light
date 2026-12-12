import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { addThing } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { getAuthState, login, resetAuthMemory, setApiUrl, setAuthFetch, syncTransport } from "../src/sync/auth.js";
import { createSyncEngine, stopShopSync } from "../src/sync/engine.js";
import { pullOnce } from "../src/sync/pull.js";
import { BACKOFF_BASE_MS, pushOnce, readSyncState, resetServerAwake } from "../src/sync/push.js";
import { deriveSyncStatus } from "../src/sync/status.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { loadJsx } from "./helpers/renderJsx.js";

// Contract sync 2, item 4 (backend security fixes B3, B4, B6): what the phone does with 503 busy, a closed
// connection, an empty pull page with a higher cursor, a thing time held to 2 minutes ahead, and which
// words the Not sent list gives the refusals the backend answers with `invalid`.

const SHOP = "0193a8c0-0000-7000-8000-0000000000c5";
const NAME = "security-contract-device";
const DAY = 86_400_000;
const contract = (path) => new globalThis.URL(`./fixtures/contract/${path}`, import.meta.url);
const busy = JSON.parse(readFileSync(contract("auth/errors/busy.json"), "utf8"));
const loginFixture = JSON.parse(readFileSync(contract("auth/login.json"), "utf8"));
const readme = readFileSync(contract("README.md"), "utf8");
let database;
let paths;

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

// The real HTTP layer (syncTransport) over a fetch that answers sign-in, then `push` and `pull` as given.
async function signInWith({ push, pull = () => ({ ok: true, status: 200, body: { events: [], things: [], cursor: 0, hasMore: false, latestSeq: 0 } }) }) {
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  paths = [];
  setAuthFetch(async (url) => {
    const path = new globalThis.URL(url).pathname;
    paths.push(path);
    if (path === "/v1/auth/login") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ...loginFixture.response, accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, shopIds: [SHOP] }) };
    }
    const answer = path === "/v1/sync/push" ? push() : pull();
    return { ok: answer.ok, status: answer.status, headers: new Headers(answer.headers ?? {}), text: async () => JSON.stringify(answer.body) };
  });
  await login({ phone: "0241234567", pin: "123456" });
}

function engineOver(transport) {
  const timers = manualTimers();
  const engine = createSyncEngine({ shopId: SHOP, database, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {}, random: () => 1, timers });
  return { engine, timers };
}

beforeEach(async () => {
  await Dexie.delete(NAME);
  database = createShopDatabase(SHOP, { name: NAME });
  database.deviceId = "device-security";
  await database.open();
  resetServerAwake();
});
afterEach(() => {
  stopShopSync();
  database.close();
  resetAuthMemory();
});

async function assertOrdinaryFailedPush({ engine, timers }, failed) {
  assert.equal(await database.outbox.count(), 2, "the records stay waiting");
  assert.equal(await database.syncRejected.count(), 0, "never refused");
  assert.deepEqual(timers.retries(), [BACKOFF_BASE_MS], "retried with the existing backoff");
  assert.equal(engine.getStatus().failures, 1);
  assert.equal(getAuthState().state, "signedIn", "no sign-out");
  assert.equal(paths.includes("/v1/auth/refresh") || paths.includes("/v1/auth/logout"), false, "no refresh and no logout");
  const chip = deriveSyncStatus({ auth: { state: "signedIn" }, engine: engine.getStatus(), counts: { rejected: 0 } });
  assert.notEqual(chip.state, "signedOut");
  assert.ok(failed.error, "the run reports the failure");
}

test("push: the backend's busy.json (status, headers and body) keeps the records and backs off", async () => {
  await sell(1200);
  await sell(800);
  await signInWith({ push: () => ({ ok: false, status: busy.status, headers: busy.responseHeaders, body: busy.response }) });
  const run = engineOver(syncTransport);
  const failed = await run.engine.run("manual");
  assert.equal(failed.error.status, 503);
  assert.equal(failed.error.code, "busy");
  await assertOrdinaryFailedPush(run, failed);
});

test("push: a closed connection (fetch throws, as with a body over 300 KB) is an ordinary failed push", async () => {
  await sell(1200);
  await sell(800);
  await signInWith({ push: () => { throw new TypeError("fetch failed"); } });
  const run = engineOver(syncTransport);
  const failed = await run.engine.run("manual");
  await assertOrdinaryFailedPush(run, failed);
});

test("pull (B4): an empty page with a higher cursor moves the cursor and the loop goes on", async () => {
  const pages = [
    { events: [], things: [], cursor: 40, hasMore: true, latestSeq: 90 },
    { events: [], things: [], cursor: 80, hasMore: true, latestSeq: 90 },
    { events: [], things: [], cursor: 90, hasMore: false, latestSeq: 90 }
  ];
  const asked = [];
  const result = await pullOnce(SHOP, { database, fetchPage: async ({ since }) => { asked.push(since); return pages.shift(); } });
  assert.equal(result.error, undefined);
  assert.deepEqual(asked, [0, 40, 80], "each request starts at the cursor of the empty page before it");
  assert.equal(result.cursor, 90);
  assert.equal((await readSyncState(database)).cursor, 90, "the cursor is stored");
  assert.equal((await readSyncState(database)).pullPending, false);
});

test("things (B6): the server holds a thing change's time to 2 minutes ahead; a phone a day ahead sends it once", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  const serverNow = Date.now();
  let sent = 0;
  // The real server: at = min(at, server time + 2 minutes), stored as the field clock t and updatedAt.
  const send = async (batch) => {
    sent += 1;
    const body = structuredClone(batch);
    for (const change of body.things ?? []) change.at = Math.min(change.at, serverNow + 120_000);
    return server.send(body);
  };
  const fast = serverNow + DAY - 60_000;
  setCurrentShopDatabase(database);
  try {
    await addThing(database.products, { id: "0193a8c0-0000-7000-8000-0000000000d1", name: "Bread", createdAt: fast, updatedAt: fast });
  } finally { setCurrentShopDatabase(null); }
  assert.equal(await database.outbox.count(), 1);

  const first = await pushOnce(SHOP, { send, database });
  assert.deepEqual([first.accepted, first.rejected, first.remaining], [1, 0, 0]);
  const held = server.thing("0193a8c0-0000-7000-8000-0000000000d1");
  assert.ok(Object.values(held.fieldClock).every((entry) => entry.t <= serverNow + 120_000), "the stored clock is held to 2 minutes ahead");
  assert.ok(held.updatedAt <= serverNow + 120_000);

  const pulled = await pullOnce(SHOP, { database, fetchPage: server.fetchPage });
  assert.equal(pulled.error, undefined);
  assert.equal(await database.outbox.count(), 0, "pulling the held time queues nothing");
  const again = await pushOnce(SHOP, { send, database });
  assert.equal(again.sent, 0, "nothing to resend");
  assert.equal(sent, 1, "one push in all");
  const local = await database.products.get("0193a8c0-0000-7000-8000-0000000000d1");
  assert.equal(local.name, "Bread");
});

test("Not sent: what the backend answers `invalid` for (decisions 22 to 24, 27) gets the general line; owner_only its own", async () => {
  const app = await loadJsx("tests/helpers/notSentEntry.js");
  const decision = (n) => readme.split("\n").find((line) => line.startsWith(`${n}. `)) ?? "";
  // The backend text itself says which code each refusal is answered with.
  for (const n of [22, 23, 24, 27]) assert.match(decision(n), /`invalid`/, `decision ${n} is answered invalid`);
  assert.match(decision(23), /never has a negative line/, "decision 23 covers the negative sale line");
  assert.match(decision(26), /`owner_only`/);
  const listed = (readme.match(/Reasons: (.*)/)?.[1] ?? "").match(/`([a-z_A-Z]+)`/g).map((code) => code.replaceAll("`", ""));
  assert.ok(listed.includes("invalid") && listed.includes("non_integer_money"), "the backend's reasons list");
  assert.equal(listed.includes("money_out_of_range"), false, "no own code for money bounds or negative lines");
  const kinds = Object.fromEntries(listed.map((reason) => [reason, app.notSentReason({ reason, table: "transactions" })]));
  assert.equal(kinds.invalid, "other", "invalid is the general line");
  assert.equal(kinds.owner_only, "ownerOnly");
  assert.equal(kinds.non_integer_money, "money");
});
