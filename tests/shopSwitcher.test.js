import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, currentShopDatabase, db, whenNoShopWrite } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, createShop, currentShopId, lastUsedShop, listShops, openShop } from "../src/db/shops.js";
import { afterSignIn } from "../src/sync/signInFlow.js";
import { switchShop } from "../src/sync/shopSwitch.js";
import { ownerShopsFrom } from "../src/sync/ownerShops.js";
import { hasUnsavedInput } from "../src/pos/unsavedInput.js";
import { createRouteState, POS_ROUTES } from "../src/pos/routes.js";

// Wiring 85 Your shops: switching waits for a save in progress, a sale is saved in the open shop only,
// the closed shop keeps its sales not sent, and sign-in opens the shop used last.

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}

beforeEach(freshDevice);

// The sales in a shop's own database, read without opening it as the current shop.
async function salesIn(shopId) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    return (await database.transactions.toArray()).filter((record) => record.type === "sale").length;
  } finally {
    database.close();
  }
}

const noSync = { stopSync() {}, startSync() {} };

test("switching waits for a save in progress: every step of it ends in the shop it started in", async () => {
  const a = await createShop("Kejetia");
  const b = await createShop("Adum");
  await openShop(a.id);
  const before = currentShopDatabase();
  // A save of many steps through `db` (each one reads `db` again, as the screens' writers do).
  const steps = [];
  const save = db.transaction("rw", db.settings, async () => {
    for (let index = 0; index < 20; index += 1) {
      await db.settings.put({ key: `step-${index}`, value: index });
      steps.push(currentShopDatabase() === before);
    }
  });
  const switching = switchShop(b.id, noSync);
  await Promise.all([save, switching]);
  assert.equal(currentShopId(), b.id, "the other shop is open");
  assert.ok(steps.every(Boolean), "the switch never moved `db` in the middle of the save");
  assert.equal(await db.settings.get("step-0"), undefined, "nothing of the save is in the new shop");
  const old = createShopDatabase(a.id);
  await old.open();
  assert.equal(await old.settings.count() >= 20, true, "the whole save is in the shop it started in");
  old.close();
});

test("whenNoShopWrite swaps only after the running writes, in the same turn as its last check", async () => {
  const a = await createShop("Kejetia");
  await openShop(a.id);
  let finished = false;
  const save = db.transaction("rw", db.settings, async () => {
    for (let index = 0; index < 10; index += 1) await db.settings.put({ key: `k-${index}`, value: index });
    finished = true;
  });
  const swapped = await whenNoShopWrite(() => finished);
  await save;
  assert.equal(swapped, true, "the swap ran after the save ended");
});

test("a sale made after a switch is saved in the open shop only; the closed shop keeps its sales not sent", async () => {
  const a = await createShop("Kejetia");
  const b = await createShop("Adum");
  await openShop(a.id);
  await recordCashSale({ amountPesewas: 700 });
  await switchShop(b.id, noSync);
  await recordCashSale({ amountPesewas: 1500 });
  assert.equal(await db.transactions.count(), 1, "the new shop has its own sale only");
  assert.equal(await salesIn(b.id), 1);
  // Switch back: the sale made in b stays in b and is counted as not sent on b's row.
  await switchShop(a.id, noSync);
  assert.equal(await salesIn(a.id), 1, "the first shop still has only its own sale");
  const rows = Object.fromEntries((await listShops()).map((row) => [row.id, row]));
  assert.equal(rows[b.id].unsentSales, 1, "b's unsent sale is kept on its row while it is closed");
});

test("switching to the open shop, or to no shop, changes nothing", async () => {
  const a = await createShop("Kejetia");
  await openShop(a.id);
  assert.equal(await switchShop(a.id, noSync), false);
  assert.equal(await switchShop("", noSync), false);
  assert.equal(currentShopId(), a.id);
});

test("sign-in opens the shop used last on this phone, not the first in the list", async () => {
  const a = await createShop("Kejetia");
  const b = await createShop("Adum");
  const local = await createShop("");
  await openShop(a.id);
  await openShop(b.id);
  await openShop(local.id);
  assert.equal(await lastUsedShop([a.id, b.id]), b.id, "b was opened after a");
  assert.equal(await lastUsedShop(["x", "y"]), "x", "no shop of the list was used here: the first");
  const opened = [];
  const result = await afterSignIn({ shopIds: [a.id, b.id] }, {
    join: async () => {},
    open: async (id) => { opened.push(id); },
    remove: async () => {},
    countRecords: async () => ({ hasRecords: true })
  });
  assert.deepEqual(opened, [b.id]);
  assert.equal(result.opened, b.id);
});

test("only an owner with two or more shops gets the switcher; a salesperson and a local shop never do", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const owner = { a: { userId: "u-1", role: "owner" }, b: { userId: "u-1", role: "owner" }, c: { userId: "u-9", role: "owner" } };
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf: (id) => owner[id] }).shops.map((row) => row.id), ["a", "b"], "another owner's shop on this phone is not listed");
  const salesperson = { a: { userId: "u-2", role: "salesperson" }, b: { userId: "u-2", role: "salesperson" } };
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf: (id) => salesperson[id] }), { owner: false, shops: [{ id: "a" }] });
  assert.deepEqual(ownerShopsFrom(rows, { currentId: "a", accountOf: () => null }), { owner: false, shops: [{ id: "a" }] });
});

test("unsaved input: a typed amount, item lines or a dirty screen ask before switching; Home and saved results do not", () => {
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.Home)), false);
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.Sell, { amountText: "0" })), false);
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.Sell, { amountText: "25" })), true);
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.SellWithItems, { saleItems: [{ name: "Bread" }] })), true);
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.SaleRecorded, { amountPesewas: 700 })), false, "a saved sale is not unsaved input");
  assert.equal(hasUnsavedInput(createRouteState(POS_ROUTES.MyItems), { dirty: true }), true, "a screen with changed values");
});
