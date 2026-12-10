import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { addEvent, addThing, updateThing } from "../src/db/envelope.js";
import { getMeta } from "../src/db/meta.js";
import { closeShop, createShop, deleteShop, openShop } from "../src/db/shops.js";
import { authFailure } from "../src/pos/authFailure.js";
import { getAuthState, logout, registerShop, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { startShopSync, stopShopSync } from "../src/sync/engine.js";
import { readSyncState, saveSyncState } from "../src/sync/push.js";
import { reconnectShop } from "../src/sync/reconnect.js";
import { resendProgress } from "../src/sync/resend.js";
import { createFakeServer } from "./helpers/fakeServer.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/contract/auth/register-shop.json", import.meta.url)));
const newPin = "783614";
const reconnect = () => reconnectShop({ name: "Updated owner", pin: newPin });
let shopId, ownerId, server, accounts, requests, firstPush, onRegister;

function resetServer() {
  accounts = [];
  server = createFakeServer();
}

function response(status, data) {
  return { ok: status < 400, status, text: async () => JSON.stringify(data) };
}

async function fetchRequest(url, init) {
  const { pathname, searchParams } = new URL(url);
  const body = init.body && JSON.parse(init.body);
  requests.push({ pathname, body, headers: init.headers });
  if (pathname === "/v1/auth/register-shop") {
    if (onRegister) return onRegister(body, init);
    if (accounts.some(row => row.userId === body.userId)) return response(409, { error: "user_id_taken" });
    if (accounts.some(row => row.shopId === body.shopId || row.phone === body.phone)) return response(409, { error: "registration_failed" });
    accounts.push({ shopId: body.shopId, userId: body.userId, phone: body.phone });
    server.registerShop(body.shopId);
    return response(201, {
      ...fixture.response, shopIds: [body.shopId], userId: body.userId, name: body.name,
      accessExpiresAt: Date.now() + 900_000, accessToken: "new-access", refreshToken: "new-refresh"
    });
  }
  if (pathname === "/v1/auth/logout") return response(204);
  if (pathname === "/v1/sync/push") {
    firstPush ??= { cursor: (await readSyncState(db)).cursor, progress: await resendProgress(db) };
    assert.equal(init.headers.authorization, "Bearer new-access");
    return response(200, server.push(body, { role: "owner", userId: ownerId }));
  }
  if (pathname === "/v1/sync/pull") return response(200, server.pull({ shopId, since: Number(searchParams.get("since")) }));
  return response(404, { error: "not_found" });
}

async function phoneSnapshot() {
  const rows = async database => Object.fromEntries(await Promise.all(
    database.tables.map(async table => [table.name, await table.toArray()])
  ));
  return { app: await rows(appDb), shop: await rows(db), auth: getAuthState() };
}

beforeEach(async () => {
  resetAuthMemory();
  await appDb.meta.clear();
  await appDb.settings.clear();
  resetServer();
  requests = [];
  onRegister = null;
  firstPush = null;
  setAuthFetch(fetchRequest);
  await setApiUrl("https://fake.test");
  shopId = (await createShop("Market")).id;
  await openShop(shopId);
  ownerId = (await getMeta()).localOwnerActorId;
  await registerShop({ ...fixture.request, userId: ownerId, shopId, shopName: "Market" });
  await logout();
  await saveSyncState(db, { cursor: 9_000 });
  requests = [];
  resetServer();
});

afterEach(async () => {
  stopShopSync();
  await closeShop();
  await deleteShop(shopId);
  resetAuthMemory();
});

test("after a wipe reconnect restores exactly the phone's records, including a queued salesperson sale and a partial edit", async () => {
  const product = { name: "Tea", defaultPricePesewas: 900, createdAt: Date.now() };
  await addThing(db.products, product);
  const ownerSale = { type: "sale", actorId: ownerId, amountPesewas: 800, total_amount: 800 };
  await addEvent(db.transactions, ownerSale);
  await db.outbox.clear(); // these records were acknowledged by the old server
  await updateThing(db.products, product.id, { defaultPricePesewas: 950 });
  const sellerSale = { type: "sale", actorId: "salesperson", soldBy: "seller", amountPesewas: 950, total_amount: 950 };
  await addEvent(db.transactions, sellerSale);
  await startShopSync(shopId).idle(); // the sign-in listener is already installed
  await reconnect();
  await startShopSync(shopId).idle();

  assert.deepEqual(firstPush, { cursor: 0, progress: { total: 4, remaining: 4 } });
  assert.deepEqual(accounts, [{ shopId, userId: ownerId, phone: fixture.request.phone }]);
  assert.equal(server.metrics.restorePushes, server.metrics.pushes);
  assert.equal(server.eventCount(), 2);
  assert.equal(server.thingCount(), 2);
  assert.equal(server.thing(shopId).data.name, "Market");
  assert.equal(server.thing(product.id).data.name, "Tea");
  assert.equal(server.thing(product.id).data.defaultPricePesewas, 950);
  assert.equal(server.event(ownerSale.id).actorId, ownerId);
  assert.equal(server.event(sellerSale.id).actorId, sellerSale.actorId);
  assert.equal(server.event(sellerSale.id).soldBy, sellerSale.soldBy);
  assert.equal((await db.transactions.get(sellerSale.id)).actorId, sellerSale.actorId);
  assert.deepEqual(await resendProgress(db), { total: 4, remaining: 0 });
  assert.equal((await appDb.meta.get("auth")).refreshToken, "new-refresh");
  assert.equal(getAuthState().name, "Updated owner");
});

test("another owner registered the same shop first: registration is refused and all phone state stays intact", async () => {
  accounts.push({ shopId, userId: "another-owner", phone: "+233208765432" });
  const before = await phoneSnapshot();
  await assert.rejects(reconnect(), error => error.code === "registration_failed" && authFailure(error).kind === "alreadyRegistered");
  assert.deepEqual(await phoneSnapshot(), before);
  assert.equal(server.metrics.pushes, 0);
});

test("offline, connection refused and timeout leave the phone intact and a second try succeeds", async () => {
  const before = await phoneSnapshot();
  for (const reason of ["offline", "connection refused", "timeout"]) {
    onRegister = (_body, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      throw new Error(reason);
    };
    await assert.rejects(reconnect(), error => authFailure(error).kind === "offline");
    assert.deepEqual(await phoneSnapshot(), before);
  }
  onRegister = null;
  await reconnect();
  await startShopSync(shopId).idle();
  assert.equal(server.thing(shopId).id, shopId);
});

test("the PIN appears only in the register request, including when a server echoes it in a refusal", async t => {
  const logs = [];
  for (const method of ["log", "info", "debug", "warn", "error"]) t.mock.method(console, method, (...args) => logs.push(args));
  const before = await phoneSnapshot();
  for (const [status, code, kind] of [[409, "user_id_taken", "shopHasAccount"], [400, "invalid_userId", "phoneNotReady"], [409, "registration_failed", "alreadyRegistered"]]) {
    onRegister = body => response(status, { error: code, detail: body });
    await assert.rejects(reconnect(), error => authFailure(error).kind === kind &&
      !JSON.stringify(error).includes(newPin) && !error.message.includes(newPin));
    assert.deepEqual(await phoneSnapshot(), before);
  }
  onRegister = null;
  await reconnect();
  await startShopSync(shopId).idle();
  for (const { pathname, body, headers } of requests) {
    if (pathname === "/v1/auth/register-shop") {
      const { pin, ...rest } = body;
      assert.equal(pin === newPin, true);
      assert.equal(JSON.stringify(rest).includes(newPin), false);
    } else assert.equal(JSON.stringify(body ?? {}).includes(newPin), false);
    assert.equal(JSON.stringify(headers).includes(newPin), false);
  }
  assert.equal(JSON.stringify(await phoneSnapshot()).includes(newPin), false);
  assert.equal(JSON.stringify(logs).includes(newPin), false);
});

test("two simultaneous reconnect calls register only once", async () => {
  const [reply, duplicate] = await Promise.all([reconnect(), reconnect()]);
  assert.equal(reply.userId, ownerId);
  assert.equal(duplicate, undefined);
  await startShopSync(shopId).idle();
  assert.equal(requests.filter(req => req.pathname === "/v1/auth/register-shop").length, 1);
});

test("a local failure while preparing the resend rolls back the queue, cursor, owner and session", async () => {
  const before = await phoneSnapshot();
  const failWrite = () => { throw new Error("storage full"); };
  db.syncState.hook("updating", failWrite);
  try {
    await assert.rejects(reconnect());
  } finally {
    db.syncState.hook("updating").unsubscribe(failWrite);
  }
  assert.deepEqual(await phoneSnapshot(), before);
  assert.equal(server.metrics.pushes, 0);
});
