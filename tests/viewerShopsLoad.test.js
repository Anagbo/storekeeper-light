import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { shopDatabaseName } from "../src/db/db.js";
import { loadCopies, markCopy, withCopy } from "../src/db/viewerCopies.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { getAuthState, loadAuth, login, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { dropRecoveryCode, holdRecoveryCode, takeStartRoute } from "../src/sync/signInFlow.js";
import { stopShopSync } from "../src/sync/engine.js";
import { resetServerAwake } from "../src/sync/push.js";
import { can } from "../src/sync/role.js";
import { switchShop } from "../src/sync/shopSwitch.js";
import { loadViewerShops, openFirstShop, resumeFirstShop, runViewerShops, setShopOpener, viewerShopsState } from "../src/sync/viewerShops.js";
import { keptChanges, keptViewerEvents } from "../src/sync/viewerChanges.js";
import { loadCombinedShops } from "../src/pos/combinedMoney.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { readFileSync } from "node:fs";

// rules_global.view_only_owner points 6 and 8: the shops of the owner who may only look load by themselves, and are
// loaded anew when the profit switch changes. Real sign-in, session, engine and pull; only the network is replaced.

const { roles } = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const [ONE, TWO, THREE] = ["a1", "a2", "a3"].map((end) => `0193a8c0-0000-7000-8000-0000000000${end}`);
const NAMES = { [ONE]: "Adenta", [TWO]: "Madina", [THREE]: "Osu" };
const VIEWER = "viewer-1";
const COST = 400;
const ITEMS = 5;
const PHONE = "0208765432";

let server;

const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? "" : JSON.stringify(body)) });
const session = () => ({
  accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000,
  userId: VIEWER, role: "viewer", shopIds: server.shopIds, shops: server.shopIds.map((id) => ({ id, name: NAMES[id] })),
  capabilities: roles.viewer.filter((name) => (server.profit || name !== "view_profit") && name !== server.without), limits: {}, planId: "pilot",
  profitSwitchAt: server.switchAt
});

async function answer(url, init) {
  const { pathname, searchParams } = new URL(url);
  if (server.offline) throw new TypeError("Failed to fetch");
  if (pathname === "/v1/auth/login" || pathname === "/v1/auth/refresh") return reply(200, session());
  if (pathname === "/v1/sync/push") {
    server.pushes += 1;
    return reply(403, { error: "forbidden" });
  }
  const [, about, what] = /^\/v1\/shops\/([^/]+)\/(changes|people)$/.exec(pathname) ?? [];
  if (what && server.changes) {
    if (what === "people") return reply(200, [{ id: "owner-1", name: "Kofi Asante", role: "owner", removed: false }]);
    const after = Number(searchParams.get("after"));
    server.changesAsked.push({ shopId: about, after });
    const all = server.changes.filter(({ kind }) => server.profit || kind !== "cost");
    const changes = all.filter(({ n }) => n > after).slice(0, server.changesPage);
    const hasMore = all.some(({ n }) => n > (changes.at(-1)?.n ?? Infinity));
    return reply(200, { changes, hasMore, next: hasMore ? changes.at(-1).n : Math.max(after, ...server.changes.map(({ n }) => n)) });
  }
  if (pathname === "/v1/viewer-events" && server.changes) return reply(200, [{ id: "e", viewerId: VIEWER, viewerName: "Kwame", kind: "profit_off", byName: "Kofi", at: 5 }, { id: "f", viewerId: VIEWER, viewerName: "Kwame", kind: "added", byName: "Kofi", at: 5 }]);
  if (pathname !== "/v1/sync/pull") return reply(404, { error: "not_found" });
  const shopId = searchParams.get("shopId");
  const since = Number(searchParams.get("since") ?? 0);
  server.pulls.push({ shopId, since, limit: Number(searchParams.get("limit")) });
  server.atOnce += 1;
  server.mostAtOnce = Math.max(server.mostAtOnce, server.atOnce);
  try {
    await new Promise((resolve) => setTimeout(resolve, 3));
    if (server.fail?.({ shopId, since })) return reply(500, { error: "server_error" });
    const limit = Math.min(Number(searchParams.get("limit") ?? 500), server.pageSize);
    return reply(200, server.records.pull({ shopId, since, limit, role: server.profit ? "owner" : "viewer" }));
  } finally {
    server.atOnce -= 1;
  }
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  stopShopSync();
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetServerAwake();
  const at = Date.now() - 60_000;
  const records = createFakeServer({ shops: [ONE, TWO, THREE] });
  for (const shopId of [ONE, TWO, THREE]) {
    const thing = (id, kind, changes) => ({ id, shopId, kind, changes, at, deviceId: "other-phone", actorId: "owner-1" });
    records.push({
      shopId, events: [],
      things: [
        thing(shopId, "shop", { name: NAMES[shopId], country: "GH", currency: "GHS", createdAt: at }),
        ...Array.from({ length: ITEMS }, (_, index) => thing(`${shopId}-item-${index}`, "product", {
          name: `Item ${index}`, defaultPricePesewas: 700, cost_price_pesewas: COST, trackStock: false, createdAt: at
        }))
      ]
    });
  }
  server = { records, shopIds: [ONE, TWO], profit: true, offline: false, fail: null, pageSize: 500, pulls: [], pushes: 0, atOnce: 0, mostAtOnce: 0,
    // null: an older server, without the calls for what was changed.
    changes: null, changesPage: 2, changesAsked: [] };
  setAuthFetch(answer);
  setShopOpener(switchShop); // As the app does (ShopChoice.jsx).
  await setApiUrl("http://fake.test");
  await startShops();
});

afterEach(async () => {
  await runViewerShops().catch(() => {});
  stopShopSync();
});

async function signIn() {
  const session = await login({ phone: PHONE, pin: "1234", country: "GH" });
  return openFirstShop(session);
}
const productsOf = (shopId) => withCopy(shopId, (database) => database.products.toArray());
const costsOf = async (shopId) => (await productsOf(shopId)).filter((product) => product.cost_price_pesewas !== undefined).length;
const onPhone = async () => (await appDb.shops.toArray()).map(({ id }) => id).filter((id) => NAMES[id]).sort();
const pulledShops = () => [...new Set(server.pulls.map(({ shopId }) => shopId))];
const quiet = async (task) => {
  const { warn } = console;
  console.warn = () => {};
  try {
    return await task();
  } finally {
    console.warn = warn;
  }
};

test("after the sign-in the first shop is there; the others come after it, one at a time", async () => {
  server.shopIds = [ONE, TWO, THREE];
  await signIn();
  assert.equal(currentShopId(), ONE, "he looks at the first shop");
  assert.deepEqual(await onPhone(), [ONE], "the sign-in waited for one shop only");
  assert.equal((await productsOf(ONE)).length, ITEMS);
  assert.deepEqual((await loadViewerShops()).shops, [
    { id: ONE, name: "Adenta", whole: true }, { id: TWO, name: "Madina", whole: false }, { id: THREE, name: "Osu", whole: false }
  ]);

  await runViewerShops();
  assert.deepEqual(await onPhone(), [ONE, TWO, THREE]);
  for (const shopId of [TWO, THREE]) assert.equal((await productsOf(shopId)).length, ITEMS);
  assert.ok((await loadViewerShops()).shops.every(({ whole }) => whole));
  assert.equal(currentShopId(), ONE, "loading another shop does not open it");
  assert.deepEqual(pulledShops(), [ONE, TWO, THREE], "in the order of the list");
  assert.equal(server.mostAtOnce, 1, "never two pulls at once");
  assert.equal(server.pushes, 0, "nothing is sent");
  assert.deepEqual(viewerShopsState().work, {});
});

test("All shops of My money asks for view_all_shops, not for an owner account, and leaves out a shop that is not whole", async () => {
  await signIn();
  assert.equal((await loadCombinedShops()).combine, false, "one shop is here: nothing to add up");
  await runViewerShops();
  const info = await loadCombinedShops();
  assert.deepEqual([info.combine, info.openId, info.shops.map(({ id }) => id)], [true, ONE, [ONE, TWO]]);
  assert.equal((await loadCombinedShops({ mayManage: () => false })).combine, false);
  await markCopy(TWO, { done: false });
  assert.equal((await loadCombinedShops()).combine, false);
});

test("the sign-in screen and the app ask for the first shop at the same moment: it is loaded and opened once", async () => {
  const session = await login({ phone: PHONE, pin: "1234", country: "GH" });
  const [fromScreen] = await Promise.all([openFirstShop(session), resumeFirstShop(), openFirstShop(session)]);
  assert.equal(fromScreen.opened, ONE);
  assert.equal(currentShopId(), ONE);
  assert.equal(server.pulls.filter(({ shopId, since }) => shopId === ONE && since === 0).length, 1);
});

test("closed in the middle of the first shop: it goes on at the next start, from the page it had", async () => {
  server.pageSize = 2;
  server.fail = ({ since }) => since >= 2;
  await assert.rejects(quiet(signIn));
  assert.notEqual(currentShopId(), ONE, "nothing half loaded is opened");
  server.fail = null;
  stopShopSync();
  await resumeFirstShop();
  assert.equal(currentShopId(), ONE);
  assert.equal((await productsOf(ONE)).length, ITEMS);
  assert.ok((await loadCopies())[ONE].done);
});

test("a shop that fails does not stop the others, and is loaded by the next run", async () => {
  server.shopIds = [ONE, TWO, THREE];
  await signIn();
  server.fail = ({ shopId }) => shopId === TWO;
  await quiet(runViewerShops);
  assert.equal(viewerShopsState().work[TWO], "failed");
  assert.equal((await productsOf(THREE)).length, ITEMS, "the shop after it is here");
  assert.equal((await loadViewerShops()).shops.find(({ id }) => id === TWO).whole, false);
  server.fail = null;
  await runViewerShops();
  assert.equal((await productsOf(TWO)).length, ITEMS);
  assert.equal(viewerShopsState().work[TWO], undefined);
});

test("asked for many times at once there is one run, and never two pulls of one shop", async () => {
  await signIn();
  await runViewerShops();
  server.pulls = [];
  await Promise.all([runViewerShops(), runViewerShops(), runViewerShops({ onlyLoad: true }), runViewerShops()]);
  assert.equal(server.mostAtOnce, 1);
  assert.equal(server.pulls.filter(({ shopId }) => shopId === TWO).length, 1);
});

test("a shop that is new in the list appears after a refresh; one that is gone loses its copy, the open one too", async () => {
  await signIn();
  await runViewerShops();
  server.shopIds = [ONE, TWO, THREE];
  await refresh();
  await runViewerShops();
  assert.deepEqual(await onPhone(), [ONE, TWO, THREE]);

  server.shopIds = [TWO, THREE];
  await refresh();
  await runViewerShops();
  assert.deepEqual(await onPhone(), [TWO, THREE]);
  assert.ok([TWO, THREE].includes(currentShopId()), "he looks at a shop he still has");
  assert.equal(await Dexie.exists(shopDatabaseName(ONE)), false, "nothing of it stays on the phone");
  assert.equal((await loadCopies())[ONE], undefined);
});

test("the profit switch off: the right goes at once, every copy is loaded anew without a cost; on again: with it", async () => {
  await signIn();
  await runViewerShops();
  for (const shopId of [ONE, TWO]) assert.equal(await costsOf(shopId), ITEMS);

  server.profit = false;
  await refresh();
  assert.equal(can("view_profit"), false, "no screen shows a profit from here on");
  await runViewerShops();
  for (const shopId of [ONE, TWO]) {
    assert.equal(await costsOf(shopId), 0, "no cost is left on the phone");
    assert.equal((await productsOf(shopId)).length, ITEMS, "everything else is");
  }
  assert.equal(currentShopId(), ONE);

  server.profit = true;
  await refresh();
  await runViewerShops();
  for (const shopId of [ONE, TWO]) assert.equal(await costsOf(shopId), ITEMS);
});

const loadedAnew = () => server.pulls.filter(({ since, limit }) => since === 0 && limit > 1).map(({ shopId }) => shopId);

test("the switch off and on again between two refreshes: the right is the same, its time is not, so every copy is loaded anew", async () => {
  server.switchAt = 1_000;
  await signIn();
  await runViewerShops();
  assert.deepEqual([ONE, TWO].map((shopId) => server.pulls.filter((pull) => pull.shopId === shopId && pull.since === 0).length), [1, 1]);
  // What a pull brought while the switch was off: a record without its cost.
  for (const shopId of [ONE, TWO]) await withCopy(shopId, (database) => database.products.update(`${shopId}-item-0`, { cost_price_pesewas: undefined }));
  server.pulls = [];
  await refresh();
  await runViewerShops();
  assert.deepEqual(loadedAnew(), [], "the same time: nothing is loaded anew");

  server.switchAt = 2_000;
  await refresh();
  assert.equal(can("view_profit"), true);
  await runViewerShops();
  assert.deepEqual(loadedAnew().sort(), [ONE, TWO]);
  for (const shopId of [ONE, TWO]) assert.equal(await costsOf(shopId), ITEMS);
  assert.deepEqual(Object.values(await loadCopies()), [1, 2].map(() => ({ profit: true, profitSwitchAt: 2_000, done: true })), "remembered with each copy");

  resetAuthMemory(); // The app closed and opened again: the time is in the kept session.
  server.pulls = [];
  await loadAuth();
  assert.equal(getAuthState().profitSwitchAt, 2_000);
  await runViewerShops();
  assert.deepEqual(loadedAnew(), []);
});

test("no time in the session (an older server): only view_profit decides; the first time that comes loads anew once", async () => {
  await signIn();
  await runViewerShops();
  assert.equal("profitSwitchAt" in getAuthState(), false);
  server.pulls = [];
  await refresh();
  await runViewerShops();
  assert.deepEqual(loadedAnew(), []);

  server.switchAt = 3_000;
  await refresh();
  await runViewerShops();
  assert.deepEqual(loadedAnew().sort(), [ONE, TWO], "loaded before it was known when the switch moved");
  server.pulls = [];
  server.switchAt = undefined;
  await refresh();
  await runViewerShops();
  assert.deepEqual(loadedAnew(), [], "gone from the session again: the right is the same");
  server.profit = false;
  await refresh();
  await runViewerShops();
  for (const shopId of [ONE, TWO]) assert.equal(await costsOf(shopId), 0, "the right still decides");
});

test("a new recovery code is held: his shop opens on Your recovery code, also when the app asked for it first", async () => {
  const session = await login({ phone: PHONE, pin: "1234", country: "GH" });
  holdRecoveryCode("ABCD-EFGH-JKLM");
  try {
    await Promise.all([resumeFirstShop(), openFirstShop(session, { next: "RecoveryCode" })]);
    assert.equal(currentShopId(), ONE);
    assert.equal(takeStartRoute(), "RecoveryCode");
  } finally {
    dropRecoveryCode();
  }
});

test("without a new code his shop opens on no page of its own", async () => {
  await signIn();
  assert.equal(takeStartRoute(), null);
});

test("the switch changed and no network: each copy stays until the server can be reached", async () => {
  await signIn();
  await runViewerShops();
  server.profit = false;
  await refresh();
  server.offline = true;
  await quiet(runViewerShops);
  for (const shopId of [ONE, TWO]) assert.equal((await productsOf(shopId)).length, ITEMS, "he keeps what he had");
  assert.equal(can("view_profit"), false);
  server.offline = false;
  await runViewerShops();
  for (const shopId of [ONE, TWO]) assert.equal(await costsOf(shopId), 0);
});

const changed = (n, kind) => ({ n, kind, thing: "item", thingId: "i", name: "Tyre", levelName: null, old: 1, new: 2, byId: "owner-1", byName: "Kofi Asante", at: n, receivedAt: n });
const keptNow = (shopId) => withCopy(shopId, async (database) => ({ ...(await keptChanges(database)), next: (await database.syncState.get("viewerChanges"))?.next }));

test("what was changed comes page by page, goes on from the last next, and starts at 0 when the switch has moved", async () => {
  server.changes = [changed(1, "price"), changed(2, "cost"), changed(3, "price"), changed(4, "deleted"), changed(5, "price")];
  server.switchAt = 1_000;
  await signIn();
  await runViewerShops();
  for (const shopId of [ONE, TWO]) {
    assert.deepEqual(server.changesAsked.filter((ask) => ask.shopId === shopId).map(({ after }) => after), [0, 2, 4]);
    const { changes, people, next } = await keptNow(shopId);
    assert.deepEqual([changes.map(({ n }) => n), people, next], [[1, 2, 3, 4, 5], [{ id: "owner-1", name: "Kofi Asante" }], 5]);
  }
  assert.deepEqual((await keptViewerEvents()).map(({ kind }) => kind), ["profit_off"], "the other events are not kept");

  server.changesAsked = [];
  server.changes.push(changed(12, "price"));
  await runViewerShops();
  assert.deepEqual(server.changesAsked.map(({ after }) => after), [5, 5], "one page for each shop, from where it was");
  assert.deepEqual((await keptNow(TWO)).changes.map(({ n }) => n), [1, 2, 3, 4, 5, 12]);

  server.changesAsked = [];
  Object.assign(server, { profit: false, switchAt: 2_000 });
  await refresh();
  await runViewerShops();
  assert.equal(server.changesAsked.find(({ shopId }) => shopId === TWO).after, 0);
  for (const shopId of [ONE, TWO]) assert.deepEqual((await keptNow(shopId)).changes.map(({ n }) => n), [1, 3, 4, 5, 12], "no cost is left on the phone");

  Object.assign(server, { profit: true, switchAt: 3_000 });
  await refresh();
  await runViewerShops();
  assert.deepEqual((await keptNow(ONE)).changes.map(({ n }) => n), [1, 2, 3, 4, 5, 12], "on again: the cost is there again");
});

test("an older server, and a plan without it: his shops load as before and nothing is asked in vain", async () => {
  await signIn();
  await quiet(runViewerShops);
  assert.deepEqual(viewerShopsState().work, {}, "no shop failed");
  for (const shopId of [ONE, TWO]) assert.equal((await productsOf(shopId)).length, ITEMS);
  assert.deepEqual((await keptNow(ONE)).changes, []);

  server.changes = [changed(1, "price")];
  server.without = "view_changes";
  await refresh();
  await runViewerShops();
  assert.deepEqual(server.changesAsked, []);
});

test("a copy with something unsent from an earlier role is neither emptied nor taken off the phone", async () => {
  await signIn();
  await runViewerShops();
  await withCopy(TWO, (database) => database.outbox.add({ opId: "left-1", recordId: "sale-1", table: "transactions", createdAt: Date.now(), pushPriority: 0 }));
  server.profit = false;
  await refresh();
  await runViewerShops();
  assert.equal(await costsOf(ONE), 0);
  assert.equal((await productsOf(TWO)).length, ITEMS);
  assert.equal(await withCopy(TWO, (database) => database.outbox.count()), 1);

  server.shopIds = [ONE];
  await refresh();
  await runViewerShops();
  assert.ok((await onPhone()).includes(TWO));
  assert.deepEqual((await loadViewerShops()).shops.map(({ id }) => id), [ONE], "he does not see it any more");
  assert.deepEqual(getAuthState().shopIds, [ONE]);
});
