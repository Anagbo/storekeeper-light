import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, db, setCurrentShopDatabase, shopDatabaseName } from "../src/db/db.js";
import { putThing } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { authFailure } from "../src/pos/authFailure.js";
import { ApiError } from "../src/sync/auth.js";
import { joinShop } from "../src/sync/join.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { afterSignIn } from "../src/sync/signInFlow.js";
import { startUp } from "../src/sync/startUp.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// The loading screen must never be endless: every step of joining a shop ends (with the amber line on 74), and a
// phone that has a shop opens from its own data.

const SHOP = "0193a8c0-0000-7000-8000-0000000000b7";
const FIRST = "boot-limit-first-device";
const LIMIT_MS = 300;
let first;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The answer of `promise`: "done", its error, or "still waiting" (the endless screen).
const outcome = (promise, ms = 3000) => Promise.race([promise.then(() => "done", (error) => error), sleep(ms).then(() => "still waiting")]);
const EMPTY_PAGE = { events: [], things: [], cursor: 0, hasMore: false };

beforeEach(async () => {
  await closeShop();
  for (const name of [FIRST, shopDatabaseName(SHOP)]) await Dexie.delete(name);
  await appDb.shops.clear();
  await appDb.meta.delete("auth");
  first = createShopDatabase(SHOP, { name: FIRST });
  first.deviceId = "first-device";
  await first.open();
  resetServerAwake();
});
afterEach(async () => {
  await closeShop();
  first.close();
});

// A server with a shop of three sales.
async function filledServer() {
  const server = createFakeServer({ shops: [SHOP] });
  const now = Date.now();
  await putThing(first.shop, { id: SHOP, shopId: SHOP, name: "Ama Provisions", country: "GH", currency: "GHS", currencyExponent: 2, createdAt: now, v: 1, deletedAt: null });
  setCurrentShopDatabase(first);
  try {
    for (const amountPesewas of [100, 200, 300]) await recordCashSale({ amountPesewas });
  } finally {
    setCurrentShopDatabase(null);
  }
  let pushed;
  do pushed = await pushOnce(SHOP, { send: server.send, database: first });
  while (pushed.remaining);
  return server;
}

async function joinsWhole(server) {
  await joinShop(SHOP, { fetchPage: server.fetchPage, limitMs: 10_000 });
  assert.equal(currentShopId(), SHOP);
  assert.equal(await db.transactions.count(), 3, "every sale once");
  assert.equal(await db.outbox.count(), 0, "nothing pulled is queued to go back");
  assert.equal((await appDb.shops.toArray()).filter((row) => row.id === SHOP).length, 1);
}

test("join: a request that never answers (or a body that never ends) ends in the amber line; trying again joins", async () => {
  const server = await filledServer();
  let answer;
  const never = new Promise((resolve) => { answer = resolve; });
  const result = await outcome(joinShop(SHOP, { fetchPage: () => never, limitMs: LIMIT_MS }));
  try {
    assert.notEqual(result, "still waiting");
    assert.deepEqual(authFailure(result), { kind: "offline" });
    assert.equal(await appDb.shops.get(SHOP), undefined, "a shop half joined is not listed");
  } finally {
    answer(EMPTY_PAGE);
  }
  await sleep(100);
  assert.equal(await appDb.shops.get(SHOP), undefined, "the attempt given up on lists nothing later");
  await joinsWhole(server);
});

test("join: records that are never applied (the phone's database does not finish) end in the amber line; trying again joins", async () => {
  const server = await filledServer();
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  let blocker;
  let blocked;
  // Another transaction holds the sales table from the moment the first page is here, so applying it waits.
  const fetchPage = async (query) => {
    const page = await server.fetchPage(query);
    blocker = new Dexie(shopDatabaseName(SHOP));
    await blocker.open();
    blocked = blocker.transaction("rw", blocker.table("transactions"), () => Dexie.waitFor(released, 60_000));
    return page;
  };
  const result = await outcome(joinShop(SHOP, { fetchPage, limitMs: LIMIT_MS }));
  try {
    assert.notEqual(result, "still waiting");
    assert.deepEqual(authFailure(result), { kind: "offline" });
    assert.equal(await appDb.shops.get(SHOP), undefined);
  } finally {
    release();
    await blocked;
    blocker?.close();
  }
  await sleep(200);
  assert.equal(await appDb.shops.get(SHOP), undefined, "the attempt given up on lists nothing later");
  await joinsWhole(server);
});

test("join: a slow shop of many pages is not cut off while each page arrives in time", async () => {
  const server = await filledServer();
  const fetchPage = async (query) => {
    await sleep(LIMIT_MS / 2);
    return server.fetchPage({ ...query, limit: 1 });
  };
  assert.equal(await outcome(joinShop(SHOP, { fetchPage, limitMs: LIMIT_MS }), 20_000), "done");
  assert.equal(await db.transactions.count(), 3);
});

test("join: a failure that answers (500, offline, records that cannot be applied) is said at once", async () => {
  await filledServer();
  for (const fetchPage of [
    async () => { throw new ApiError(500, ""); },
    async () => { throw new TypeError("Failed to fetch"); },
    async () => ({})
  ]) {
    const result = await outcome(joinShop(SHOP, { fetchPage, limitMs: LIMIT_MS }));
    assert.ok(result instanceof Error);
    assert.deepEqual(authFailure(result), { kind: "offline" });
    assert.equal(await appDb.shops.get(SHOP), undefined);
  }
});

test("sign-in: a joined shop that never opens does not leave 74 waiting", async () => {
  const result = await outcome(afterSignIn({ shopIds: [SHOP] }, {
    join: async () => {},
    lastUsed: async () => SHOP,
    open: () => new Promise(() => {}),
    limitMs: LIMIT_MS
  }));
  assert.notEqual(result, "still waiting");
  assert.deepEqual(authFailure(result), { kind: "offline" });
});

test("a signed-in phone that has a shop opens with the network dead, and asks the server nothing", async () => {
  const { id } = await startShops();
  await closeShop();
  await appDb.meta.put({ key: "auth", refreshToken: "kept", refreshExpiresAt: Date.now() + 1000, userId: "u-1", role: "owner", shopIds: [id] });
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = () => { asked += 1; return new Promise(() => {}); };
  try {
    assert.equal(await outcome(startUp()), "done");
    assert.equal(currentShopId(), id);
    assert.equal(asked, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
