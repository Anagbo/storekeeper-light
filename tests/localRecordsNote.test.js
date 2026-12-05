import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { becomeRole, freshShop, has, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Wiring 91 Records from before (salesperson): after a salesperson's sign-in parks a local shop with
// records, a note at the top of Home names its items and sales until Got it. Through the real PosApp.

const noteNode = (app) => [...walk(app.view.tree)].find((node) => node.props?.["data-local-records-note"] !== undefined) ?? null;

// A local shop (open, filled by `fill`) and the shop of the account, then a salesperson's sign-in to it.
async function signInOverLocalShop(fill) {
  const { m, shopId: localId } = await freshShop();
  await fill(m);
  const server = await m.shops.createShop("Adum Stores", { now: Date.now() + 1000 });
  await m.shops.openShop(server.id);
  await m.preferences.setPreference("posSetupCompleted", true);
  await m.shops.openShop(localId);
  await becomeRole(m, server.id, "salesperson");
  const result = await m.afterSignIn({ shopIds: [server.id] }, { join: async () => {} });
  return { m, localId, serverId: server.id, result };
}

const itemsAndSale = async (m) => {
  await m.products.createProduct({ name: "Milo", sellingPricePesewas: 500 });
  await m.products.createProduct({ name: "Sugar", sellingPricePesewas: 300 });
  await m.sales.recordCashSale({ amountPesewas: 700 });
};

async function homeAs(m, shopId, role) {
  const app = await openAs(m, shopId, role);
  reloadQueries();
  return app.settle();
}

test("a salesperson sees the note on Home after sign-in; Got it removes it, also after a restart", async () => {
  const { m, localId, serverId, result } = await signInOverLocalShop(itemsAndSale);
  assert.equal(result.parked, localId);
  assert.deepEqual((await m.appDb.shops.get(localId)).beforeNote, { items: 2, sales: 1 }, "counted at sign-in, kept on the parked shop");

  let app = await homeAs(m, serverId, "salesperson");
  assert.match(textOf(noteNode(app)), /This phone keeps 2 items and 1 sale from before\. Only the shop’s owner can see them\./);
  app.restoreConsole();

  // Still there after a restart until Got it.
  app = await homeAs(m, serverId, "salesperson");
  assert.ok(noteNode(app), "shown until Got it");
  await app.tap("Got it");
  reloadQueries();
  await app.settle();
  assert.equal(noteNode(app), null, "gone after Got it");
  assert.equal(has(app, "Got it"), false);
  app.restoreConsole();

  await m.shops.closeShop();
  await m.startUp();
  app = await homeAs(m, serverId, "salesperson");
  assert.equal(noteNode(app), null, "gone after a restart");
  assert.equal((await m.appDb.shops.get(localId)).parked, true, "the shop stays parked");
  app.restoreConsole();
});

test("no note when the parked shop has no items and no sales", async () => {
  const { m, localId, serverId } = await signInOverLocalShop((m) => m.db.customers.add({ id: "c-1", name: "Kofi" }));
  const row = await m.appDb.shops.get(localId);
  assert.equal(row.parked, true);
  assert.equal(row.beforeNote, undefined);
  const app = await homeAs(m, serverId, "salesperson");
  assert.equal(noteNode(app), null);
  app.restoreConsole();
});

test("an owner never sees the note, and a salesperson sees none when no shop was parked", async () => {
  const { m, serverId } = await signInOverLocalShop(itemsAndSale);
  let app = await homeAs(m, serverId, "owner");
  assert.equal(noteNode(app), null, "never for an owner");
  app.restoreConsole();

  const fresh = await freshShop();
  app = await homeAs(fresh.m, fresh.shopId, "salesperson");
  assert.equal(noteNode(app), null, "nothing parked");
  app.restoreConsole();
});

test("an unanswered records question parked at start-up in a salesperson session keeps the counts too", async () => {
  const { m, shopId: localId } = await freshShop();
  await itemsAndSale(m);
  await m.shops.closeShop();
  await m.appDb.shops.update(localId, { pendingChoice: true });
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "salesperson", shopIds: ["server-shop"] });
  await m.startUp();
  assert.deepEqual((await m.appDb.shops.get(localId)).beforeNote, { items: 2, sales: 1 });
});
