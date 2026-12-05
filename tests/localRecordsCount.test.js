import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { countLocalRecords } from "../src/db/localRecords.js";
import { setShopIdentity } from "../src/db/meta.js";
import { saveSellMode, setPreference } from "../src/db/preferences.js";
import { createProduct } from "../src/db/products.js";
import { closeShop, createShop, currentShopId, openShop } from "../src/db/shops.js";
import { resetAuthMemory } from "../src/sync/auth.js";
import { afterSignIn } from "../src/sync/signInFlow.js";

// Report of 5 Dec 2026: after a sign-in a local shop is deleted only when it holds zero records of
// any kind, deleted ones counted, whatever its setup flag. Any record parks it instead.

const noJoin = { join: async () => {} };

// The server shop (already on the phone, as after a join) and the open local shop.
async function localAndServerShop() {
  const server = await createShop("Adum", { now: 1 });
  const local = await createShop("", { now: 2 });
  await openShop(server.id);
  await setShopIdentity({ shopId: server.id, localOwnerActorId: "u-1" });
  await openShop(local.id);
  await setShopIdentity({ shopId: local.id, localOwnerActorId: "u-1" });
  return { local, server };
}

async function databaseExists(shopId) {
  return (await Dexie.getDatabaseNames()).some((name) => name.endsWith(shopId));
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
});

test("an empty local shop with Numbers chosen and setup finished is deleted silently", async () => {
  const { local, server } = await localAndServerShop();
  await saveSellMode("numbers");
  await setPreference("posSetupCompleted", true);
  assert.equal((await countLocalRecords(local.id)).hasRecords, false, "settings are not records");
  const result = await afterSignIn({ shopIds: [server.id] }, noJoin);
  assert.equal(result.opened, server.id);
  assert.equal(result.replaced, local.id);
  assert.equal(result.parked, null);
  assert.equal(await appDb.shops.get(local.id), undefined, "its row is gone");
  assert.equal(await databaseExists(local.id), false, "its database is gone");
});

test("a local shop holding only a deleted customer is kept and parked", async () => {
  const { local, server } = await localAndServerShop();
  await db.customers.put({ id: "c-1", name: "Ama", nameLower: "ama", createdAt: 3, updatedAt: 4, deletedAt: 4 });
  const counts = await countLocalRecords(local.id);
  assert.equal(counts.customers, 1, "a deleted record still counts");
  assert.equal(counts.hasRecords, true);
  const result = await afterSignIn({ shopIds: [server.id] }, noJoin);
  assert.equal(result.replaced, null);
  assert.equal(result.parked, local.id);
  assert.equal((await appDb.shops.get(local.id)).parked, true);
  assert.equal(await databaseExists(local.id), true);
});

test("a local shop with items is parked; its records are counted while it is closed too", async () => {
  const { local, server } = await localAndServerShop();
  await createProduct({ name: "Rice", price: "25.00" });
  const result = await afterSignIn({ shopIds: [server.id] }, noJoin);
  assert.equal(result.replaced, null);
  assert.equal(result.parked, local.id);
  assert.equal(currentShopId(), server.id);
  const counts = await countLocalRecords(local.id);
  assert.equal(counts.items, 1);
  assert.equal(counts.unsent > 0, true, "the item waits to be sent");
  assert.equal(counts.hasRecords, true);
  assert.equal((await countLocalRecords(server.id)).hasRecords, false, "the new shop’s own record is not counted");
});

test("a download failure leaves the local shop open and untouched", async () => {
  const { local } = await localAndServerShop();
  await createProduct({ name: "Rice", price: "25.00" });
  const before = await countLocalRecords(local.id);
  await assert.rejects(afterSignIn({ shopIds: ["0193a8c0-0000-7000-8000-0000000000c1"] }, {
    join: async () => { throw new Error("offline"); }
  }));
  assert.equal(currentShopId(), local.id, "still open");
  const row = await appDb.shops.get(local.id);
  assert.notEqual(row.parked, true, "not parked");
  assert.deepEqual(await countLocalRecords(local.id), before, "its records are all there");
});

test("an empty shop that is still empty after a failed download is not deleted either", async () => {
  const { local } = await localAndServerShop();
  await assert.rejects(afterSignIn({ shopIds: ["0193a8c0-0000-7000-8000-0000000000c2"] }, {
    join: async () => { throw new Error("offline"); }
  }));
  assert.equal(currentShopId(), local.id);
  assert.ok(await appDb.shops.get(local.id));
  assert.equal(await databaseExists(local.id), true);
});
