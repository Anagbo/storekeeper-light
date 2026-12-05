import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { setShopIdentity } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { dropLocalRecordsQuestion, keepAsAnotherShop, keptShopName } from "../src/sync/localRecordsQuestion.js";
import { afterSignIn, takeStartRoute } from "../src/sync/signInFlow.js";

// Wiring 90 "Shop name on Keep" (5 Dec 2026): the server refuses a blank or invalid name, so a local
// shop without a valid one is sent as "My other shop" and keeps that name on the phone.

async function keep(localName) {
  const local = await createShop(localName, { now: 1 });
  const server = await createShop("Adum", { now: 2 });
  await openShop(server.id);
  await setShopIdentity({ shopId: server.id, localOwnerActorId: "u-1" });
  await openShop(local.id);
  await recordCashSale({ amountPesewas: 700 });
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role: "owner", shopIds: [server.id] })
  }));
  await afterSignIn(await login({ phone: "0244123456", pin: "482913" }), { join: async () => {} });
  const added = [];
  await keepAsAnotherShop({
    add: async (body) => { added.push(body); },
    startSync: () => ({ run: async () => {} }),
    stopSync: () => {}
  });
  const database = createShopDatabase(local.id);
  const record = await database.shop.get(local.id);
  database.close();
  return { sent: added[0].shopName, record, row: await appDb.shops.get(local.id) };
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

test("a local shop never named is sent as My other shop and keeps that name on the phone", async () => {
  const { sent, record, row } = await keep("");
  assert.equal(sent, "My other shop");
  assert.equal(record.name, "My other shop");
  assert.equal(row.name, "My other shop");
});

test("a named local shop is sent with its own name", async () => {
  const { sent, record, row } = await keep("Kejetia");
  assert.equal(sent, "Kejetia");
  assert.equal(record.name, "Kejetia");
  assert.equal(row.name, "Kejetia");
});

test("a name the server refuses (blank, over 100 characters) becomes the default; 100 characters is kept", () => {
  assert.equal(keptShopName("   "), "My other shop");
  assert.equal(keptShopName(undefined), "My other shop");
  assert.equal(keptShopName("a".repeat(101)), "My other shop");
  assert.equal(keptShopName("a".repeat(100)), "a".repeat(100));
});
