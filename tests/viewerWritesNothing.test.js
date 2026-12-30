import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { upsertCustomer } from "../src/db/customers.js";
import { currentShopDatabase } from "../src/db/db.js";
import * as envelope from "../src/db/envelope.js";
import * as envelopeBulk from "../src/db/envelopeBulk.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { ViewOnlyError } from "../src/db/ownerOnly.js";
import { createProduct } from "../src/db/products.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, createShop, openShop, saveShopName, startShops } from "../src/db/shops.js";
import { getShopState } from "../src/db/shopState.js";
import { recordStockIn } from "../src/db/stock.js";
import { login, logout, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { createSyncEngine, stopShopSync } from "../src/sync/engine.js";

// rules_global.view_only_owner point 2: on the phone of the owner who may only look no shop record is made, changed or
// queued. Every exported function of the two central writers is called here; tests/outboxWritePaths.test.js proves that
// nothing else writes to a synced table. A function added later is in the test by itself: it must refuse him, or be
// named below with the reason it may run.
const MAY_RUN = {
  isAboutPerson: "reads", assertPersonLink: "checks", stampCommon: "makes a record, stores nothing", actorIdNow: "reads",
  currentActorId: "reads", stampEvent: "makes a record, stores nothing", stampThing: "makes a record, stores nothing", isDeleted: "reads",
  touchThing: "makes the changes, stores nothing", changedFields: "reads", nextClock: "makes a clock, stores nothing",
  newThingWithClock: "makes a record, stores nothing", soldByAllowed: "checks", isOtherSellerChosen: "reads",
  writePulledRecords: "what the server sent, never queued", writeCache: "numbers this phone counted, never queued"
};
const WRITERS = Object.entries({ ...envelope, ...envelopeBulk }).filter(([name, value]) => typeof value === "function" && !(name in MAY_RUN));

let shopId;

function answerAs(role) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds: [shopId] })
  }));
}

async function signInAs(role) {
  answerAs(role);
  await login({ phone: "0244123456", pin: "482913" });
}

async function dump(database = currentShopDatabase()) {
  const all = {};
  for (const table of database.tables) all[table.name] = await table.toArray();
  return all;
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
});
afterEach(() => { stopShopSync(); resetAuthMemory(); });

test("viewer writes nothing: every writer of the two central files refuses him before anything is stored", async () => {
  assert.ok(WRITERS.length >= 11, WRITERS.map(([name]) => name).join(", "));
  for (const name of Object.keys(MAY_RUN)) assert.equal(typeof envelope[name], "function", `${name} is no longer there: take it out of the list`);
  const customer = await upsertCustomer({ name: "Kofi Boateng", phone: "0208765432" });
  const id = customer?.id ?? customer;
  for (const state of ["signed in", "signed out"]) {
    if (state === "signed in") await signInAs("viewer"); else await logout();
    const database = currentShopDatabase();
    const before = await dump();
    // Some take a table first, some the shop's database: each is called both ways.
    for (const [name, write] of WRITERS) for (const first of [database.customers, database]) {
      const call = async () => write(first, name === "updateThing" ? id : { id: "new", name: "Esi", added: [], edited: [], events: [] }, { name: "Changed" });
      await assert.rejects(call, (error) => error instanceof ViewOnlyError && error.code === "view_only", `${name}, ${state}`);
    }
    assert.deepEqual(await dump(), before, state);
  }
});

test("viewer writes nothing: a save of the app leaves no record and no row to send", async () => {
  await createProduct({ name: "Rice", sellingPricePesewas: 1_000 });
  const product = (await currentShopDatabase().products.toArray())[0];
  await signInAs("viewer");
  const before = await dump();
  const saves = {
    "cash sale": () => recordCashSale({ amountPesewas: 1_200 }),
    customer: () => upsertCustomer({ name: "Esi Owusu", phone: "0208765433" }),
    reminder: () => recordReminderSent({ customerId: "c-1", name: "Esi Owusu" }),
    "stock in": () => recordStockIn({ productId: product.id, quantityMilli: 1_000 }),
    item: () => createProduct({ name: "Beans", sellingPricePesewas: 1_000 }),
    "shop name": () => saveShopName("Another name")
  };
  for (const [name, save] of Object.entries(saves)) await assert.rejects(save(), (error) => ["view_only", "notAllowed"].includes(error.code), name);
  assert.deepEqual(await dump(), before);
});

test("viewer writes nothing: a shop that brought no shop record opens, and none is made; for an owner it is, as before", async () => {
  for (const [role, kept] of [["viewer", 0], ["owner", 1]]) {
    await signInAs(role);
    await currentShopDatabase().shop.clear();
    await currentShopDatabase().outbox.clear();
    await appDb.shops.update(shopId, { name: "Ama’s Provisions" });
    await closeShop();
    await openShop(shopId);
    assert.equal(getShopState().name, "Ama’s Provisions", role);
    assert.equal(getShopState().country, "GH", role);
    assert.equal(await currentShopDatabase().shop.count(), kept, role);
    assert.equal(await currentShopDatabase().outbox.count(), kept, role);
  }
});

test("viewer writes nothing: a shop only on this phone, nobody's account, can still be made", async () => {
  await signInAs("viewer");
  const row = await createShop("");
  assert.ok(await appDb.shops.get(row.id));
});

function engineWith({ send, refreshSession = async () => {} }) {
  const seen = { sent: 0, pulled: 0, refreshed: 0, timers: 0 };
  const engine = createSyncEngine({
    shopId, timers: { setTimeout: () => { seen.timers += 1; }, clearTimeout() {} }, database: currentShopDatabase(), prepare: async () => {}, isHeld: async () => false, isOnline: () => true,
    refreshSession: async () => { seen.refreshed += 1; await refreshSession(); },
    transport: {
      send: async (body) => { seen.sent += 1; return send(body); },
      fetchPage: async () => { seen.pulled += 1; return { events: [], things: [], cursor: 0, hasMore: false }; }
    }
  });
  return { engine, seen };
}

const refusal = (code) => Object.assign(new Error(code), { status: 403, code });

test("viewer writes nothing: his phone never sends, also what waited before he had this role; it still reads", async () => {
  await signInAs("salesperson");
  await recordCashSale({ amountPesewas: 1_200 });
  const waiting = await currentShopDatabase().outbox.toArray();
  assert.ok(waiting.length > 0);
  await signInAs("viewer");
  const { engine, seen } = engineWith({ send: async () => assert.fail("sent") });
  for (const reason of ["start", "manual", "signIn", "shopSetting"]) await engine.run(reason);
  engine.stop();
  assert.equal(seen.sent, 0);
  assert.ok(seen.pulled >= 2);
  assert.deepEqual(await currentShopDatabase().outbox.toArray(), waiting, "kept as it was");
});

test("viewer writes nothing: a push answered view_only is not repeated: one refresh brings the role and the pull goes on", async () => {
  await signInAs("salesperson");
  await recordCashSale({ amountPesewas: 1_200 });
  const { engine, seen } = engineWith({ send: async () => { throw refusal("view_only"); }, refreshSession: () => signInAs("viewer") });
  assert.deepEqual(await engine.run("manual"), { ok: true });
  assert.deepEqual([seen.sent, seen.refreshed, seen.pulled], [1, 1, 1]);
  await engine.run("manual");
  assert.equal(seen.sent, 1);
  engine.stop();
});

for (const code of ["view_only", "app_update_required"]) {
  test(`viewer writes nothing: ${code} again after the refresh stops the sync until a sign-in, with no retry of its own`, async () => {
    await signInAs("salesperson");
    await recordCashSale({ amountPesewas: 1_200 });
    const { engine, seen } = engineWith({ send: async () => { throw refusal(code); } });
    assert.equal((await engine.run("manual")).error.code, code);
    assert.deepEqual(await engine.run("manual"), { skipped: "refused" });
    assert.deepEqual([seen.sent, seen.refreshed, seen.timers], [2, 1, 0]);
    assert.ok(await currentShopDatabase().outbox.count() > 0, "nothing is lost");
    engine.stop();
  });
}
