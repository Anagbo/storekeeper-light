import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { shopDatabaseName } from "../src/db/db.js";
import { loadShopAccounts, rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, createShop, currentShopId, startShops } from "../src/db/shops.js";
import { loadCopies, withCopy } from "../src/db/viewerCopies.js";
import { getAccessLost, heldShop, loadAccessLost, noteAccessLost, resetAccessLostMemory } from "../src/sync/accessLost.js";
import { getAuthState, loadAuth, login, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { startShopSync, stopShopSync } from "../src/sync/engine.js";
import { resetServerAwake } from "../src/sync/push.js";
import { switchShop } from "../src/sync/shopSwitch.js";
import { finishViewerLost, noteLostAtSignIn } from "../src/sync/viewerLost.js";
import { openFirstShop, runViewerShops, setShopOpener } from "../src/sync/viewerShops.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { loadJsx } from "./helpers/renderJsx.js";

// 92 for the owner who may only look (rules_global.view_only_owner): the owner removed him or blocked his phone. Real
// sign-in, session, engine and pull; only the network is replaced.

const { roles } = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const [ONE, TWO] = ["a1", "a2"].map((end) => `0193a8c0-0000-7000-8000-0000000000${end}`);
const PHONE = "0208765432";
const AT = new Date(2026, 11, 30, 14, 20).getTime();
const REMOVED = { error: "removed_from_shop", message: "server text", removedByName: "Kofi Asante", removedAt: AT };
const BLOCKED = { error: "device_revoked", message: "server text", byName: "Kofi Asante", at: AT };

let server;
const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? "" : JSON.stringify(body)) });
const session = () => ({
  accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000,
  userId: server.userId, role: server.role, shopIds: server.shopIds, shops: server.shopIds.map((id) => ({ id, name: "Shop" })),
  ...(server.role === "viewer" && { capabilities: roles.viewer, limits: {}, planId: "pilot" })
});

async function answer(url) {
  const { pathname, searchParams } = new URL(url);
  if (server.lost) return reply(403, server.lost);
  if (pathname === "/v1/auth/login" || pathname === "/v1/auth/refresh") return reply(200, session());
  if (/\/changes$/.test(pathname)) return reply(200, { changes: [{ n: 1, kind: "price", thing: "item", at: 5 }], next: 1, hasMore: false });
  if (/\/people$/.test(pathname)) return reply(200, []);
  if (pathname === "/v1/viewer-events") return reply(200, [{ id: "e", kind: "profit_off", byName: "Kofi", at: 5 }]);
  if (pathname !== "/v1/sync/pull") return reply(404, { error: "not_found" });
  const shopId = searchParams.get("shopId");
  if (server.closed === shopId) return reply(403, REMOVED);
  return reply(200, server.records.pull({ shopId, since: Number(searchParams.get("since") ?? 0), limit: 500, role: "viewer" }));
}

const { warn } = console;
beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  console.warn = () => {};
  stopShopSync();
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetAccessLostMemory();
  resetServerAwake();
  server = { records: createFakeServer({ shops: [ONE, TWO] }), userId: "viewer-1", role: "viewer", shopIds: [ONE, TWO], lost: null, closed: null };
  setAuthFetch(answer);
  setShopOpener(switchShop); // As the app does (ShopChoice.jsx).
  await setApiUrl("http://fake.test");
  await startShops();
});
afterEach(async () => {
  await runViewerShops().catch(() => {});
  stopShopSync();
  console.warn = warn;
});

const signIn = async () => {
  await openFirstShop(await login({ phone: PHONE, pin: "1234", country: "GH" }));
  await runViewerShops();
};
const kept = async () => {
  const names = await Dexie.getDatabaseNames();
  return [ONE, TWO].filter((id) => names.includes(shopDatabaseName(id)));
};
const askAgain = () => startShopSync(currentShopId()).run("foreground");
const leaveUnsent = (shopId) => withCopy(shopId, (database) => database.outbox.add({ opId: "left-1", recordId: "sale-1", table: "transactions", createdAt: Date.now(), pushPriority: 0 }));

for (const [what, lost] of [["removed", REMOVED], ["this phone blocked", BLOCKED]]) {
  test(`${what}: the page knows who and when, his sign-in ends and the copies of all his shops leave the phone`, async () => {
    await signIn();
    assert.deepEqual(await kept(), [ONE, TWO]);
    assert.ok(await appDb.settings.get("viewerEvents"));
    server.lost = lost;
    await askAgain();

    const { reason, viewer, byName, byAt } = getAccessLost();
    assert.deepEqual([reason, viewer, byName, byAt], [lost.error, true, "Kofi Asante", AT]);
    assert.deepEqual(await kept(), []);
    assert.deepEqual(await loadCopies(), {});
    assert.equal(await appDb.settings.get("viewerEvents"), undefined, "nor what was changed for him");
    assert.equal(getAuthState().state, "signedOut");
    assert.ok(currentShopId() && ![ONE, TWO].includes(currentShopId()), "an empty shop is open, as on a new phone");
    assert.equal((await appDb.shops.toArray()).length, 1);

    // As after a reload.
    resetAccessLostMemory();
    resetAuthMemory();
    await loadAuth();
    await loadAccessLost();
    assert.equal(getAccessLost().byName, "Kofi Asante", "the same page again");
  });
}

test("closed halfway: the copies that were left go when the app starts again", async () => {
  await signIn();
  await appDb.meta.put({ key: "accessLost", reason: "removed_from_shop", viewer: true, userId: "viewer-1", at: 1 });
  resetAccessLostMemory();
  // As the page does when it comes (ViewerLost.jsx), twice at the same moment.
  const lost = await loadAccessLost();
  await Promise.all([finishViewerLost(lost), finishViewerLost(lost)]);
  assert.equal((await appDb.shops.toArray()).length, 1);
  assert.deepEqual(await kept(), []);
  assert.equal(getAuthState().state, "signedOut");
});

test("no name or no time from the server: neither is kept; a refusal without them is still his page", async () => {
  await signIn();
  server.lost = { error: "device_revoked", byName: "Kofi Asante" };
  await askAgain();
  assert.equal(getAccessLost().viewer, true);
  assert.equal(getAccessLost().byName, undefined);
  assert.deepEqual(await kept(), []);
});

test("a copy with something unsent from an earlier role stays, held; the others go; an old hold with nothing in it stops nothing", async () => {
  await signIn();
  const open = currentShopId();
  const other = open === ONE ? TWO : ONE;
  await leaveUnsent(other);
  await appDb.shops.update(open, { held: { userId: "viewer-1", reason: "removed_from_shop", at: 1 } });
  server.lost = REMOVED;
  await askAgain();
  assert.deepEqual(await kept(), [other]);
  assert.equal((await heldShop(other)).userId, "viewer-1");
  assert.equal(await withCopy(other, (database) => database.outbox.count()), 1);
});

test("one shop closed for him while the other stays: only that one goes, no page", async () => {
  await signIn();
  const open = currentShopId();
  const other = open === ONE ? TWO : ONE;
  server.closed = open;
  server.shopIds = [other];
  await askAgain();
  await runViewerShops();
  assert.equal(getAccessLost(), null);
  assert.deepEqual(await kept(), [other]);
  assert.equal(currentShopId(), other);
  assert.equal(getAuthState().state, "signedIn");
});

test("told at a sign-in: his copies go; on a phone of somebody else only the page comes and nothing of theirs is touched", async () => {
  await signIn();
  const refusal = async () => login({ phone: PHONE, pin: "1234", country: "GH" }).then(() => null, (error) => error);
  server.lost = REMOVED;
  // Signed out before, as after a reload: the phone knows him by his number only.
  await appDb.meta.put({ key: "auth", phone: "+233208765432", name: "Kwame" });
  resetAuthMemory();
  await loadAuth();
  await loadShopAccounts();
  await noteLostAtSignIn(await refusal(), PHONE);
  assert.equal(getAccessLost().viewer, true);
  assert.deepEqual(await kept(), []);

  const { id } = await createShop("Adwoa’s shop");
  await rememberShopAccounts([id], { userId: "owner-9", role: "owner", phone: "+233244000111" }, { replace: true });
  await switchShop(id);
  await noteLostAtSignIn(await refusal(), PHONE);
  assert.equal(currentShopId(), id);
  assert.equal(await heldShop(id), null);
  assert.equal(getAccessLost().viewer, true);
});

test("somebody else’s number refused at a sign-in: 92 for them; while he is signed in his shops have no part in it", async () => {
  await signIn();
  server.lost = { error: "removed_from_shop", message: "server text" };
  const refusal = await login({ phone: "0244000111", pin: "1234", country: "GH" }).catch((error) => error);
  await assert.rejects(noteLostAtSignIn(refusal, "0244000111"), (error) => error === refusal);
  assert.equal(getAccessLost(), null);
  assert.deepEqual(await kept(), [ONE, TWO]);

  await appDb.meta.put({ key: "auth", phone: "", name: "" });
  resetAuthMemory();
  await loadAuth();
  await loadShopAccounts();
  await switchShop((await createShop("")).id);
  await noteLostAtSignIn(refusal, "0244000111");
  assert.deepEqual([getAccessLost().reason, getAccessLost().viewer], ["removed_from_shop", undefined]);
  assert.deepEqual(await kept(), [ONE, TWO]);
});

test("a salesperson and an owner: 92 as before, signed in still, the shop kept and held", async () => {
  for (const role of ["salesperson", "owner"]) {
    server.role = role;
    server.userId = `${role}-1`;
    const shopId = currentShopId();
    await appDb.shops.update(shopId, { held: undefined });
    server.shopIds = [shopId];
    await appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: server.userId, role, shopIds: [shopId], phone: "+233208765432", name: "Ama" });
    resetAuthMemory();
    await loadAuth();
    await refresh();
    server.lost = { error: "removed_from_shop", message: "server text" };
    const error = await refresh().catch((reason) => reason);
    const lost = await noteAccessLost(error);
    assert.equal(lost.viewer, undefined);
    assert.equal(lost.shopId, shopId);
    assert.equal((await heldShop(shopId)).userId, server.userId);
    assert.equal(getAuthState().state, "signedIn");
    server.lost = null;
  }
});

test("the words: who and when, blocked, and without a name or a time", async () => {
  const { viewerLostTexts } = await loadJsx("src/pos/ViewerLost.jsx");
  assert.deepEqual(viewerLostTexts({ reason: "removed_from_shop", byName: "Kofi Asante", byAt: AT }), {
    title: "You can no longer see these shops",
    line: "Kofi Asante removed you on 30/12/2026, 14:20.",
    help: "If this is not right, talk to Kofi or to StoreKeeper support."
  });
  assert.equal(viewerLostTexts({ reason: "device_revoked", byName: "Kofi Asante", byAt: AT }).line, "Kofi Asante blocked this phone on 30/12/2026, 14:20.");
  assert.deepEqual(viewerLostTexts({ reason: "removed_from_shop" }), {
    title: "You can no longer see these shops", line: "", help: "If this is not right, talk to StoreKeeper support."
  });
});
