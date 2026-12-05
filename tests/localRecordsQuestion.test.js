import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { setShopIdentity } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { shopAccount } from "../src/db/shopAccounts.js";
import { closeShop, createShop, currentShopId, openShop, parkShop } from "../src/db/shops.js";
import { ApiError, login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import {
  dropLocalRecordsQuestion, keepAsAnotherShop, leaveOnThisPhone, localRecordsQuestion, noteShopLimit, planShopLimit,
  refusedShopLimit, shopLimitReached
} from "../src/sync/localRecordsQuestion.js";
import { loadOwnerShops, ownerShopsFrom } from "../src/sync/ownerShops.js";
import { afterSignIn, takeStartRoute } from "../src/sync/signInFlow.js";

// Wiring 90 (approved 5 Dec 2026): after an owner's sign-in, a local-only shop with records is a
// question before the server shop opens. Keep as another shop sends it to the owner's account (its own
// id) and syncs it under the owner's id; Leave on this phone only parks it. Your shops (85) lists a
// parked shop for an owner only, with the tag "On this phone only".

async function signInAs(role, shopIds, extra = {}) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds, ...extra })
  }));
  return login({ phone: "0244123456", pin: "482913" });
}

// A local-only shop with a sale (open) and a server shop already on the phone, opened by the person
// who signs in (src/db/shopOpener.js).
async function localAndServerShop() {
  const local = await createShop("Kejetia", { now: 1 });
  const server = await createShop("Adum", { now: 2 });
  await openShop(server.id);
  await setShopIdentity({ shopId: server.id, localOwnerActorId: "u-1" });
  await openShop(local.id);
  await recordCashSale({ amountPesewas: 700 });
  return { local, server };
}

const noJoin = { join: async () => {} };

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  dropLocalRecordsQuestion();
  takeStartRoute();
  await setApiUrl("http://sync.test");
});
afterEach(() => {
  resetAuthMemory();
  dropLocalRecordsQuestion();
});

test("an owner's sign-in with records asks first: nothing opens, nothing is parked or deleted; the counts are countLocalRecords'", async () => {
  const { local, server } = await localAndServerShop();
  const reply = await signInAs("owner", [server.id]);
  const opened = [];
  const result = await afterSignIn(reply, { ...noJoin, open: async (id) => opened.push(id), next: "RecoveryCode" });
  assert.equal(result.question, true);
  assert.equal(result.opened, null);
  assert.deepEqual(opened, [], "the server shop waits for the answer");
  assert.equal(currentShopId(), local.id);
  const question = localRecordsQuestion();
  assert.equal(question.localId, local.id);
  assert.equal(question.target, server.id);
  assert.equal(question.counts.sales, 1);
  assert.equal(question.counts.items, 0);
  assert.notEqual((await appDb.shops.get(local.id))?.parked, true);
});

test("a salesperson's sign-in is never asked: the local shop is parked as before", async () => {
  const { local, server } = await localAndServerShop();
  const reply = await signInAs("salesperson", [server.id]);
  const result = await afterSignIn(reply, noJoin);
  assert.equal(result.question, undefined);
  assert.equal(localRecordsQuestion(), null);
  assert.equal(result.parked, local.id);
});

test("Leave on this phone only: the local shop is parked, the server shop opens on the route asked for, the question goes", async () => {
  const { local, server } = await localAndServerShop();
  await afterSignIn(await signInAs("owner", [server.id]), { ...noJoin, next: "RecoveryCode" });
  assert.equal(await leaveOnThisPhone(), true);
  assert.equal((await appDb.shops.get(local.id)).parked, true);
  assert.equal(currentShopId(), server.id);
  assert.equal(takeStartRoute(), "RecoveryCode");
  assert.equal(localRecordsQuestion(), null);
});

test("Keep as another shop: sent with its own id, recorded as the owner's, its waiting sale pushed under the owner's id, then the server shop opens", async () => {
  const { local, server } = await localAndServerShop();
  const before = (await db.transactions.toArray())[0];
  assert.notEqual(before.actorId, "u-1", "made before the sign-in, under the phone's own id");
  await afterSignIn(await signInAs("owner", [server.id]), noJoin);
  const added = [];
  const pushed = [];
  const transport = {
    send: async (body) => { pushed.push(body); return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] }; },
    fetchPage: async () => ({ changes: [], cursor: 0, hasMore: false })
  };
  let stopped = 0;
  await keepAsAnotherShop({
    add: async (body) => { added.push(body); },
    startSync: (shopId) => createSyncEngine({ shopId, database: db, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {} }),
    stopSync: () => { stopped += 1; }
  });
  assert.deepEqual(added, [{ shopId: local.id, shopName: "Kejetia", country: "GH" }]);
  assert.deepEqual(shopAccount(local.id), { userId: "u-1", role: "owner" });
  const sale = pushed.flatMap((body) => body.events).find((event) => event.id === before.id);
  assert.ok(sale, "the waiting sale was pushed");
  assert.equal(sale.actorId, "u-1", "under the owner's id");
  assert.ok(pushed.every((body) => body.shopId === local.id), "in the kept shop, under its own id");
  assert.equal(stopped, 1);
  assert.equal(currentShopId(), server.id);
  assert.notEqual((await appDb.shops.get(local.id)).parked, true, "kept, not parked");
  assert.equal(localRecordsQuestion(), null);
});

test("Keep refused by the server (limit_reached) or not reached (offline): the question stays and the local shop stays open", async () => {
  const { local, server } = await localAndServerShop();
  await afterSignIn(await signInAs("owner", [server.id]), noJoin);
  for (const error of [new ApiError(403, "limit_reached", { error: "limit_reached", limit: 2 }), new TypeError("Failed to fetch")]) {
    await assert.rejects(keepAsAnotherShop({ add: async () => { throw error; } }));
    assert.equal(localRecordsQuestion()?.localId, local.id);
    assert.equal(currentShopId(), local.id);
  }
  assert.equal(shopAccount(local.id), null, "not recorded as the owner's");
  assert.equal(refusedShopLimit(new ApiError(403, "limit_reached", { limit: 2 })), 2);
  noteShopLimit(2);
  assert.equal(shopLimitReached(localRecordsQuestion()), true, "Keep stays disabled from now on");
  assert.equal(localRecordsQuestion().maxShops, 2);
});

test("the plan limit known at sign-in (limits.max_shops) disables Keep when the owner already has that many shops", async () => {
  const { server } = await localAndServerShop();
  const reply = await signInAs("owner", [server.id], { limits: { max_shops: 1 } });
  assert.equal(planShopLimit(reply), 1);
  assert.equal(planShopLimit({}), null, "the pilot plan has no limit");
  await afterSignIn(reply, noJoin);
  assert.equal(shopLimitReached(localRecordsQuestion()), true);
  assert.equal(shopLimitReached({ maxShops: 3, shopCount: 1 }), false);
  assert.equal(shopLimitReached({ maxShops: null, shopCount: 9 }), false);
});

test("Your shops: a parked shop is listed for a signed-in owner only, with parked set and no sales-not-sent line", async () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "p", parked: true }];
  const accounts = { a: { userId: "u-1", role: "owner" }, b: { userId: "u-1", role: "owner" } };
  const accountOf = (id) => accounts[id] ?? null;
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf, ownerSession: { userId: "u-1" } }).shops.map((row) => row.id), ["a", "b", "p"]);
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf, ownerSession: null }).shops.map((row) => row.id), ["a", "b"], "signed out: not listed");
  const salesperson = { a: { userId: "u-2", role: "salesperson" }, b: { userId: "u-2", role: "salesperson" } };
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf: (id) => salesperson[id] ?? null, ownerSession: null }), { owner: false, shops: [{ id: "a" }] }, "a salesperson never sees it");
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "p", accountOf, ownerSession: { userId: "u-1" } }).shops.map((row) => row.id), ["a", "b", "p"], "open in a parked shop, the owner still sees every shop");
  assert.equal(ownerShopsFrom(rows, { currentId: "p", accountOf, ownerSession: null }).owner, false);

  const { local, server } = await localAndServerShop();
  await signInAs("owner", [server.id]);
  await openShop(server.id);
  await parkShop(local.id);
  await appDb.shops.update(local.id, { unsentSales: 1 });
  const loaded = await loadOwnerShops({ accountOf: (id) => (id === server.id ? { userId: "u-1", role: "owner" } : null) });
  assert.equal(loaded.canSwitch, true);
  const parked = loaded.shops.find((shop) => shop.id === local.id);
  assert.equal(parked.parked, true);
  assert.equal(parked.unsentSales, 0, "a parked shop never sends: no not-sent line");
  assert.equal(loaded.shops.find((shop) => shop.id === server.id).parked, false, "no tag on any other shop");
});
