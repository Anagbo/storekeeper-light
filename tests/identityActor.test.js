import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { currentShopDatabase } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, createShop, openShop, startShops } from "../src/db/shops.js";
import { login, logout, registerShop, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { resetServerAwake } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Identity (owner decision, 2 Dec 2026): every record carries the signed-in user's id; unsent records
// under another id are given it before a push. The stub server refuses any other actor, as the real one.

const KOFI = "8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41";
const AMA = "5f0c2d7e-8a41-4b6e-9c3a-1e2f4d6b8a90";
let shopId;
let server;
let signedInId;

// Who used this phone before is not known (an older app), so any user may sign in (src/db/shopOpener.js).
async function signInAs(userId, role = "owner") {
  await rememberShopAccounts([shopId], { userId: null, role: null }, { replace: true });
  signedInId = userId;
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId, role, shopIds: [shopId] })
  }));
  await login({ phone: "0244123456", pin: "482913" });
}

// Pushes through the engine; a record by anyone but the signed-in user is refused (invalid_actor).
async function sync() {
  const send = async (body) => {
    const foreign = body.events.filter((event) => event.actorId !== signedInId);
    const reply = await server.send({ ...body, events: body.events.filter((event) => event.actorId === signedInId) });
    return { ...reply, rejected: [...reply.rejected, ...foreign.map(({ id }) => ({ id, reason: "invalid_actor" }))] };
  };
  const engine = createSyncEngine({ shopId, transport: { send, fetchPage: server.fetchPage }, isOnline: () => true });
  return engine.run();
}

const sale = () => recordCashSale({ amountPesewas: 1200 });
const stored = (id) => currentShopDatabase().transactions.get(id);

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetServerAwake();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  server = createFakeServer({ shops: [shopId] });
});
afterEach(() => resetAuthMemory());

test("identity: an owner who signs up keeps the id already on the records", async () => {
  const before = await sale();
  const { localOwnerActorId } = await getMeta();
  let sent;
  setAuthFetch(async (_url, init) => {
    sent = JSON.parse(init.body);
    return { ok: true, status: 201, text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: sent.userId, role: "owner", shopIds: [shopId] }) };
  });
  await registerShop({ name: "Ama", userId: localOwnerActorId, shopId, shopName: "Shop", phone: "0244123456", pin: "482913" });
  signedInId = sent.userId;
  const after = await sale();
  assert.deepEqual(await sync(), { ok: true });
  for (const { id } of [before, after]) assert.equal(server.event(id).actorId, localOwnerActorId);
  assert.equal(await currentShopDatabase().syncRejected.count(), 0);
});

test("identity: after sign-in a new record is by the signed-in user, also once signed out and restarted", async () => {
  await signInAs(KOFI, "salesperson");
  assert.equal((await stored((await sale()).id)).actorId, KOFI);
  await logout();
  assert.equal((await stored((await sale()).id)).actorId, KOFI, "signed out");
  await closeShop();
  resetAuthMemory();
  await startShops();
  assert.equal((await stored((await sale()).id)).actorId, KOFI, "restarted");
});

test("identity: an unsent record with another id is rewritten, then accepted; a sent one is never touched", async () => {
  await signInAs(KOFI, "salesperson");
  const sent = await sale();
  await sync();
  await logout();
  const unsent = await sale();
  await signInAs(AMA);
  assert.deepEqual(await sync(), { ok: true });
  assert.equal(server.event(unsent.id).actorId, AMA);
  assert.equal((await stored(unsent.id)).actorId, AMA);
  assert.equal(server.event(sent.id).actorId, KOFI);
  assert.equal((await stored(sent.id)).actorId, KOFI);
  const database = currentShopDatabase();
  assert.deepEqual([await database.outbox.count(), await database.syncRejected.count()], [0, 0]);
});

test("identity: a restored record another person made on another phone keeps its id", async () => {
  const theirs = await sale();
  await currentShopDatabase().transactions.update(theirs.id, { deviceId: "another-phone", actorId: KOFI });
  await signInAs(AMA);
  await sync();
  assert.equal((await stored(theirs.id)).actorId, KOFI);
});

test("identity: a push for one shop leaves another shop's unsent records alone", async () => {
  const other = await createShop("Other");
  await openShop(other.id);
  const { localOwnerActorId } = await getMeta();
  const theirs = await sale();
  await openShop(shopId);
  await signInAs(AMA);
  await sale();
  await sync();
  await openShop(other.id);
  assert.equal((await stored(theirs.id)).actorId, localOwnerActorId);
});
