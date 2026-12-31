import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import React from "react";
import { appDb } from "../src/db/appDb.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { rememberShopAccounts, shopAccount } from "../src/db/shopAccounts.js";
import { closeShop, createShop, openShop, startShops } from "../src/db/shops.js";
import { changePin, getAuthState, loadAuth, login, logout, recoverOwnerPin, refresh, registerShop, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { isLocked, resetOwnerLockMemory, setLockPin } from "../src/sync/ownerLock.js";
import { can, limit, planAllows, usePlanAllows } from "../src/sync/role.js";

// rules_global.looks_setting: planAllows(name) = does the shop's plan allow it for everyone who sees the shop
// (planCapabilities of the session reply, before the role); can(name) = may this person do it.
const contract = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const ALL = contract.capabilities;
const SALESPERSON = contract.roles.salesperson;
const LOOKS = ["choose_palette", "choose_export_look"];
const FREE = ALL.filter((name) => !["view_reports", "view_profit", "set_costs", ...LOOKS].includes(name));
const fixture = (name) => JSON.parse(readFileSync(`tests/fixtures/contract/auth/${name}.json`, "utf8"));
const looks = () => LOOKS.map((name) => planAllows(name));

let shopId;

function replyWith(role, extra = {}) {
  const body = {
    accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000,
    userId: "u-1", role, shopIds: [shopId], capabilities: role === "owner" ? ALL : SALESPERSON, limits: {}, planId: "any", ...extra
  };
  setAuthFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }));
}

async function signInAs(role, extra) {
  replyWith(role, extra);
  await login({ phone: "0244123456", pin: "482913" });
}

async function restart() {
  await closeShop();
  resetAuthMemory();
  await loadAuth();
  await startShops();
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetOwnerLockMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
});
afterEach(() => resetAuthMemory());

test("planAllows: the pilot list says yes to both looks, a free list says no", async () => {
  await signInAs("owner", { planCapabilities: ALL });
  assert.deepEqual(looks(), [true, true]);
  await signInAs("owner", { capabilities: FREE, planCapabilities: FREE });
  assert.deepEqual(looks(), [false, false]);
  assert.equal(planAllows("sell"), true);
});

test("planAllows: only the list says yes, not the plan's id; an unknown name is a no", async () => {
  await signInAs("owner", { capabilities: FREE, planCapabilities: FREE, planId: "pilot" });
  assert.deepEqual(looks(), [false, false], "named pilot, but not in the list");
  await signInAs("owner", { planCapabilities: ["choose_palette", "something_new"], planId: "free" });
  assert.deepEqual(looks(), [true, false], "named free, but in the list");
  for (const name of ["something_new", "", undefined]) assert.equal(planAllows(name), false, String(name));
});

test("planAllows: a session or an account without the field, and a shop never connected, are a no until a refresh", async () => {
  assert.deepEqual(looks(), [false, false], "never connected");
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL, limits: {}, planId: "pilot" }, { replace: true });
  assert.deepEqual(looks(), [false, false], "an account kept from before the field");
  await signInAs("owner");
  assert.deepEqual([looks(), can("choose_palette")], [[false, false], true], "a session without it");
  await restart();
  assert.equal(getAuthState().state, "signedIn");
  assert.deepEqual(looks(), [false, false], "the same after a restart");
  replyWith("owner", { planCapabilities: ALL });
  await refresh();
  assert.deepEqual(looks(), [true, true], "the refresh brought it");
});

test("planAllows: kept through a restart and a sign-out; a refresh follows a plan change", async () => {
  await signInAs("owner", { planCapabilities: ALL });
  await restart();
  assert.deepEqual(looks(), [true, true], "restarted while signed in");
  replyWith("owner", { capabilities: FREE, planCapabilities: FREE });
  await refresh();
  assert.deepEqual(looks(), [false, false], "the plan changed");
  replyWith("owner", { planCapabilities: ALL });
  await refresh();
  await logout();
  assert.deepEqual(looks(), [true, true], "signed out");
  await restart();
  assert.equal(getAuthState().state, "signedOut");
  assert.deepEqual(looks(), [true, true], "restarted while signed out");
});

test("planAllows: each shop keeps its own list", async () => {
  await signInAs("owner", { planCapabilities: ALL });
  await logout();
  const { id: second } = await createShop("Adum");
  await rememberShopAccounts([second], { userId: "u-1", role: "owner", capabilities: FREE, limits: {}, planCapabilities: FREE, planId: "free" }, { replace: true });
  assert.deepEqual(looks(), [true, true]);
  await openShop(second);
  assert.deepEqual(looks(), [false, false], "the second shop");
  await openShop(shopId);
  assert.deepEqual(looks(), [true, true], "back in the first");
});

test("planAllows: a salesperson of a pilot shop gets a yes, and may still not choose", async () => {
  await signInAs("salesperson", { planCapabilities: ALL });
  assert.deepEqual(looks(), [true, true]);
  for (const name of LOOKS) assert.equal(can(name), false, name);
  await logout();
  assert.deepEqual([looks(), can("choose_palette")], [[true, true], false], "signed out");
});

test("planAllows: a locked owner phone still gets the shop's answer", async () => {
  await signInAs("owner", { planCapabilities: ALL, limits: { max_shops: 2 } });
  await setLockPin("4821");
  assert.equal(isLocked(), true);
  assert.deepEqual([looks(), can("choose_palette")], [[true, true], false]);
  assert.equal(limit("max_shops"), 2);
});

test("usePlanAllows: a screen is told when a refresh changes the plan", async () => {
  await signInAs("owner", { planCapabilities: ALL });
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const before = internals.H;
  let hook;
  internals.H = { useSyncExternalStore: (subscribe, snapshot) => { hook = { subscribe, snapshot }; return snapshot(); } };
  try {
    assert.equal(usePlanAllows("choose_palette"), true);
  } finally {
    internals.H = before;
  }
  let told = 0;
  const stop = hook.subscribe(() => { told += 1; });
  replyWith("owner", { capabilities: FREE, planCapabilities: FREE });
  await refresh();
  stop();
  assert.ok(told > 0);
  assert.equal(hook.snapshot(), false);
});

// The contract's own replies, one per session endpoint.
const CALLS = {
  "register-shop": (request) => registerShop(request),
  login: (request) => login(request),
  "change-pin": (request) => changePin(request),
  "recover-owner-pin": (request) => recoverOwnerPin(request),
  refresh: () => refresh()
};
for (const [name, call] of Object.entries(CALLS)) {
  test(`planAllows: the ${name} reply's list is kept, for the session and for the shop`, async () => {
    const { request, status, response } = fixture(name);
    // A refresh needs a session to refresh: one that carries no list.
    if (name === "refresh") await signInAs("owner", { userId: response.userId, shopIds: response.shopIds });
    setAuthFetch(async () => ({ ok: true, status, text: async () => JSON.stringify({ ...response, accessExpiresAt: Date.now() + 900_000 }) }));
    await call({ ...request, country: "GH" });
    // The contract's auth replies do not list the two price level names, the four of the view-only owner and the two
    // of returns yet (capabilities.json does).
    const listed = ALL.filter((name) => !["manage_price_levels", "change_sale_price_level", "view_all_shops", "view_changes", "manage_viewers", "upload_stock", "record_returns", "undo_returns"].includes(name));
    assert.deepEqual(response.planCapabilities, listed);
    assert.deepEqual(getAuthState().planCapabilities, listed);
    assert.deepEqual((await appDb.meta.get("auth")).planCapabilities, listed);
    assert.deepEqual(shopAccount(response.shopIds[0]).planCapabilities, listed);
  });
}
