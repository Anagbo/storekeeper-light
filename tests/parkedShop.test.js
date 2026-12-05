import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { setShopIdentity } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { CURRENT_SHOP_KEY, closeShop, createShop, currentShopId, listShops, openShop, parkShop, startShops } from "../src/db/shops.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { pushOnce } from "../src/sync/push.js";
import { currentRole, roleFor } from "../src/sync/role.js";
import { afterSignIn } from "../src/sync/signInFlow.js";
import { switchShop } from "../src/sync/shopSwitch.js";

// Wiring 90, 91, 74 (parked shop rules): a local-only shop kept after a sign-in to another shop is
// parked. Start-up never opens it, only an owner opens it from Your shops, and it never syncs.

const noSync = { stopSync() {}, startSync() {} };

async function signInAs(role, shopIds) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds })
  }));
  await login({ phone: "0244123456", pin: "482913" });
}

// A local shop with a sale (made first, so it is the oldest) and a server shop B, as after a sign-in.
// Both belong to the one person this phone belongs to (src/db/shopOpener.js); the local shop is open.
async function localAndServerShop() {
  const local = await createShop("Kejetia", { now: 1 });
  const server = await createShop("Adum", { now: 2 });
  await openShop(server.id);
  await setShopIdentity({ shopId: server.id, localOwnerActorId: "u-1" });
  await openShop(local.id);
  await setShopIdentity({ shopId: local.id, localOwnerActorId: "u-1" });
  await recordCashSale({ amountPesewas: 700 });
  return { local, server };
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
});
afterEach(() => resetAuthMemory());

test("sign-in parks a kept local shop with records; start-up never opens it, with or without the current-shop setting", async () => {
  const { local, server } = await localAndServerShop();
  const result = await afterSignIn({ shopIds: [server.id] }, { join: async () => {}, isUntouched: async () => false });
  assert.equal(result.opened, server.id);
  assert.equal(result.parked, local.id);
  assert.equal((await appDb.shops.get(local.id)).parked, true, "kept on the phone, parked");

  await closeShop();
  await appDb.settings.delete(CURRENT_SHOP_KEY);
  assert.equal((await startShops()).id, server.id, "no current-shop setting: not the oldest shop, which is parked");

  await closeShop();
  await appDb.settings.put({ key: CURRENT_SHOP_KEY, value: local.id });
  assert.equal((await startShops()).id, server.id, "the setting naming the parked shop is ignored");
  assert.equal(currentShopId(), server.id);
});

test("start-up with only a parked shop starts as a fresh phone; the parked shop and its sale stay", async () => {
  const local = await createShop("Kejetia");
  await openShop(local.id);
  await recordCashSale({ amountPesewas: 700 });
  await closeShop();
  await parkShop(local.id);
  await appDb.settings.delete(CURRENT_SHOP_KEY);
  const opened = await startShops();
  assert.notEqual(opened.id, local.id, "a new default shop");
  assert.equal(await db.transactions.count(), 0, "the new shop is empty");
  const rows = await listShops();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === local.id).parked, true);
});

test("a salesperson session cannot open a parked shop, not even through Your shops", async () => {
  const { local, server } = await localAndServerShop();
  await openShop(server.id);
  await parkShop(local.id);
  await signInAs("salesperson", [server.id, local.id]);
  await assert.rejects(openShop(local.id), { name: "ParkedShopError" });
  await assert.rejects(openShop(local.id, { ownerChoice: true }), { name: "ParkedShopError" });
  await assert.rejects(switchShop(local.id, noSync), { name: "ParkedShopError" });
  assert.equal(currentShopId(), server.id, "the open shop stays open");
  const salesperson = { state: "signedIn", role: "salesperson", shopIds: [] };
  assert.equal(roleFor({ auth: salesperson, shopId: local.id, account: null, parked: true }), "salesperson", "never owner, even with no account kept");
  assert.equal(roleFor({ auth: { state: "signedOut" }, shopId: local.id, account: null, parked: true }), "salesperson");
});

test("an owner session opens a parked shop from Your shops only; it is the owner's there", async () => {
  const { local, server } = await localAndServerShop();
  await openShop(server.id);
  await parkShop(local.id);
  await signInAs("owner", [server.id]);
  await assert.rejects(openShop(local.id), { name: "ParkedShopError" }, "no owner choice: refused");
  assert.equal(await switchShop(local.id, noSync), true);
  assert.equal(currentShopId(), local.id);
  assert.equal(currentRole(), "owner");
  assert.equal(await db.transactions.count(), 1, "its records are there");
});

test("the sync engine skips a parked shop even when the session lists it; a push never sends or re-stamps it", async () => {
  const { local } = await localAndServerShop();
  await parkShop(local.id);
  const sent = [];
  const transport = { send: async (body) => { sent.push(body); return { acceptedIds: [], rejected: [] }; }, fetchPage: async () => { sent.push("pull"); return { changes: [], cursor: 0, hasMore: false }; } };
  const engine = createSyncEngine({ shopId: local.id, database: db, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {} });
  assert.deepEqual(await engine.run("start"), { skipped: "parked" });
  engine.stop();

  const before = (await db.transactions.toArray())[0];
  const pushed = await pushOnce(local.id, { send: transport.send, actorId: "u-9", database: db });
  assert.equal(pushed.skipped, "parked");
  assert.equal(pushed.sent, 0);
  assert.equal(pushed.remaining > 0, true, "its unsent records stay");
  assert.deepEqual(sent, [], "nothing went to the server");
  assert.equal((await db.transactions.get(before.id)).actorId, before.actorId, "the sale keeps its actor");
});
