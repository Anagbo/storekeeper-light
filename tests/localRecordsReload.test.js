import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { setShopIdentity } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { shopAccount } from "../src/db/shopAccounts.js";
import { CURRENT_SHOP_KEY, closeShop, createShop, currentShopId, openShop, parkShop } from "../src/db/shops.js";
import { ApiError, login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { dropLocalRecordsQuestion, keepAsAnotherShop, leaveOnThisPhone, localRecordsQuestion } from "../src/sync/localRecordsQuestion.js";
import { afterSignIn, takeStartRoute } from "../src/sync/signInFlow.js";
import { startUp } from "../src/sync/startUp.js";

// Wiring 90 reload rule (5 Dec 2026): until the owner answers, the choice stays pending on the local
// shop's row and the next start asks again before any shop opens. A salesperson session never sees it.

async function signInAs(role, shopIds) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds })
  }));
  return login({ phone: "0244123456", pin: "482913" });
}

// A local-only shop with a sale (open) and a server shop already on the phone.
async function localAndServerShop() {
  const local = await createShop("Kejetia", { now: 1 });
  const server = await createShop("Adum", { now: 2 });
  await openShop(server.id);
  await setShopIdentity({ shopId: server.id, localOwnerActorId: "u-1" });
  await openShop(local.id);
  await recordCashSale({ amountPesewas: 700 });
  return { local, server };
}

// The app is closed and started again: nothing in memory is left.
async function reload() {
  await closeShop();
  resetAuthMemory();
  dropLocalRecordsQuestion();
  takeStartRoute();
}

const flag = async (id) => (await appDb.shops.get(id)).pendingChoice;

async function asked() {
  const shops = await localAndServerShop();
  await afterSignIn(await signInAs("owner", [shops.server.id]), { join: async () => {} });
  return shops;
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  dropLocalRecordsQuestion();
  takeStartRoute();
  await setApiUrl("http://sync.test");
});
afterEach(async () => {
  await closeShop();
  resetAuthMemory();
  dropLocalRecordsQuestion();
});

test("asking stores only the flag on the local shop's row", async () => {
  const { local, server } = await asked();
  const row = await appDb.shops.get(local.id);
  assert.equal(row.pendingChoice, true);
  assert.deepEqual(Object.keys(row).sort(), ["country", "createdAt", "id", "name", "pendingChoice"]);
  assert.equal(await flag(server.id), undefined);
});

test("a reload before the answer asks again with the counts, and no shop is open", async () => {
  const { local, server } = await asked();
  await reload();
  assert.deepEqual(await startUp(), { question: true });
  assert.equal(currentShopId(), null, "neither the local shop nor the server shop is open");
  const question = localRecordsQuestion();
  assert.equal(question.localId, local.id);
  assert.equal(question.target, server.id);
  assert.equal(question.counts.sales, 1);
  assert.equal(question.counts.items, 0);
  assert.equal(question.shopCount, 1);
  assert.equal(await flag(local.id), true);
});

test("after a reload, Leave on this phone only parks the shop, opens the server shop and clears the flag", async () => {
  const { local, server } = await asked();
  await reload();
  await startUp();
  await leaveOnThisPhone();
  assert.equal(currentShopId(), server.id);
  assert.equal((await appDb.shops.get(local.id)).parked, true);
  assert.equal(await flag(local.id), undefined);
  await reload();
  assert.deepEqual(await startUp(), { question: false });
  assert.equal(currentShopId(), server.id);
});

test("after a reload, Keep as another shop sends the local shop's waiting sale, opens the server shop and clears the flag", async () => {
  const { local, server } = await asked();
  await reload();
  await startUp();
  const pushed = [];
  const transport = {
    send: async (body) => { pushed.push(body); return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] }; },
    fetchPage: async () => ({ changes: [], cursor: 0, hasMore: false })
  };
  const added = [];
  await keepAsAnotherShop({
    add: async (body) => { added.push(body); },
    startSync: (shopId, { database }) => createSyncEngine({ shopId, database, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {} }),
    stopSync: () => {}
  });
  assert.deepEqual(added, [{ shopId: local.id, shopName: "Kejetia", country: "GH" }]);
  const events = pushed.flatMap((body) => body.events);
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, "u-1");
  assert.ok(pushed.every((body) => body.shopId === local.id));
  assert.deepEqual(shopAccount(local.id), { userId: "u-1", role: "owner" });
  assert.equal(currentShopId(), server.id);
  assert.equal(await flag(local.id), undefined);
});

test("a failed Keep as another shop leaves the flag set: the next start asks again", async () => {
  const { local } = await asked();
  await assert.rejects(keepAsAnotherShop({ add: async () => { throw new ApiError(500, "server_error"); } }));
  assert.equal(await flag(local.id), true);
  await reload();
  await startUp();
  await assert.rejects(keepAsAnotherShop({ add: async () => { throw new TypeError("Failed to fetch"); } }));
  assert.equal(await flag(local.id), true);
  assert.equal(localRecordsQuestion()?.localId, local.id);
  assert.equal(currentShopId(), null);
});

test("a salesperson session ignores the flag: no question, the shop is parked, another shop opens", async () => {
  const { local, server } = await asked();
  await signInAs("salesperson", [server.id]);
  await appDb.settings.put({ key: CURRENT_SHOP_KEY, value: local.id });
  await reload();
  assert.deepEqual(await startUp(), { question: false });
  assert.equal(localRecordsQuestion(), null);
  assert.equal(currentShopId(), server.id);
  assert.equal((await appDb.shops.get(local.id)).parked, true);
  assert.equal(await flag(local.id), true, "still the owner's to answer");
});

test("a shop parked by a Leave that could not open is still asked about", async () => {
  const { local } = await asked();
  await parkShop(local.id);
  await reload();
  assert.deepEqual(await startUp(), { question: true });
});
