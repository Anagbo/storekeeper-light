import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import React from "react";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { currentActorId } from "../src/db/envelope.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { getShopState, shopGeneration, subscribeShop } from "../src/db/shopState.js";
import { closeShop, createShop, openShop, startShops } from "../src/db/shops.js";
import { recordStockArrived } from "../src/db/stock.js";
import { verifySellerPin } from "../src/lib/sellerPinHash.js";
import { OWNER_ONLY_ROUTES, rowsFor, screenAllowed } from "../src/pos/ownerRoutes.js";
import { POS_ROUTES } from "../src/pos/routes.js";
import { getAuthState, loadAuth, login, logout, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { CAPABILITIES } from "../src/sync/capabilities.js";
import { loadOwnerShops } from "../src/sync/ownerShops.js";
import {
  changeLockPin, hasLockPin, isLocked, loadOwnerLock, lock, lockWaitSeconds, OWNER_LOCK_KEY, removeLockPin, resetOwnerLockMemory,
  setLockPin, unlock
} from "../src/sync/ownerLock.js";
import { can, currentRole, isOwner, limit, useCanCheck } from "../src/sync/role.js";
import { startUp } from "../src/sync/startUp.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { product } from "./helpers/builders.js";
import { loadJsx } from "./helpers/renderJsx.js";
import { waitFor } from "./helpers/waitFor.js";

// rules_global.owner_lock, points 1 to 3, 8 and 9: the lock state and what it closes, through the API only
// (no screen uses it yet).
const OWNER = "u-1";
const PIN = "4821";
const OTHER_PIN = "1357";
// Written out by hand, not read from the app: what a salesperson may do.
const SALESPERSON = ["sell", "take_debt_payment", "view_today", "view_owed", "manage_customers", "view_items", "receive_stock", "invoices", "record_returns"];
const CONTRACT_CAPABILITIES = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const OK = { status: "ok" };
const WRONG = { status: "wrong" };

let shopId;

function reply(role, extra = {}) {
  return {
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: OWNER, role, shopIds: [shopId], ...extra })
  };
}

async function signInAs(role, extra) {
  setAuthFetch(async () => reply(role, extra));
  await login({ phone: "0244123456", pin: "482913" });
}

// The page loaded again: nothing in memory, then the app's own start.
async function reload() {
  await closeShop();
  resetAuthMemory();
  resetOwnerLockMemory();
  await loadAuth();
  await startUp();
}

// A second shop of the same owner on this phone.
async function secondShop() {
  const { id } = await createShop("Adum");
  await rememberShopAccounts([id], { userId: OWNER, role: "owner" }, { replace: true });
  return id;
}

const stored = () => appDb.meta.get(OWNER_LOCK_KEY);
const ownerOpen = () => can("view_reports");

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetOwnerLockMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  // The one person this phone belongs to (src/db/shopOpener.js).
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: OWNER });
});
afterEach(() => resetAuthMemory());

// --- Point 1: what a locked phone may do ---

test("every capability: the owner's answer unlocked, the salesperson's locked, the owner's again after Unlock", async () => {
  await signInAs("owner");
  const answers = () => CAPABILITIES.filter((name) => can(name));
  assert.deepEqual([...CAPABILITIES], CONTRACT_CAPABILITIES);
  assert.equal(CONTRACT_CAPABILITIES.length, 33);
  for (const name of CAPABILITIES) assert.equal(can(name), true, `unlocked: ${name}`);
  await setLockPin(PIN);
  for (const name of CAPABILITIES) assert.equal(can(name), SALESPERSON.includes(name), `locked: ${name}`);
  assert.equal(answers().length, 9);
  assert.equal(can("something_new"), false);
  assert.deepEqual(await unlock(PIN), OK);
  for (const name of CAPABILITIES) assert.equal(can(name), true, `after Unlock: ${name}`);
});

test("locked is the plan AND the salesperson's: a plan without view_owed stays without it, and the limits stay", async () => {
  await signInAs("owner", { capabilities: CAPABILITIES.filter((name) => name !== "view_owed"), limits: { max_shops: 2 }, planId: "basic" });
  await setLockPin(PIN);
  assert.deepEqual(CAPABILITIES.filter((name) => can(name)), ["sell", "take_debt_payment", "view_today", "manage_customers", "view_items", "receive_stock", "invoices", "record_returns"]);
  assert.equal(limit("max_shops"), 2);
});

test("the person stays the owner: role, session and the actor of a sale", async () => {
  await signInAs("owner");
  const before = getAuthState();
  await setLockPin(PIN);
  assert.deepEqual([isOwner(), currentRole(), getAuthState()], [true, "owner", before]);
  assert.equal(await currentActorId(db), OWNER);
  const sale = await recordCashSale({ amountPesewas: 500 });
  assert.equal(sale.actorId, OWNER);
  assert.equal("soldBy" in sale, false);
});

// The hook as React calls it: the same array on every call (or React draws forever), and told of every change.
test("useCanCheck: one stable list, locked or not, and a screen is told when the lock changes", async () => {
  await signInAs("owner");
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const before = internals.H;
  let hook;
  internals.H = { useSyncExternalStore: (subscribe, snapshot) => { hook = { subscribe, snapshot }; return snapshot(); } };
  try {
    useCanCheck();
  } finally {
    internals.H = before;
  }
  let told = 0;
  const stop = hook.subscribe(() => { told += 1; });
  const open = hook.snapshot();
  assert.equal(hook.snapshot(), open, "unlocked");
  await setLockPin(PIN);
  assert.equal(told, 2, "told of the lock, and of the remount");
  const locked = hook.snapshot();
  assert.deepEqual([...locked], SALESPERSON);
  for (let index = 0; index < 5; index += 1) assert.equal(hook.snapshot(), locked, "locked: the same array");
  await unlock(PIN);
  assert.equal(told, 3);
  assert.equal(hook.snapshot(), open);
  stop();
});

test("routes and rows: every owner route closed while locked, every other one open, and the owner rows gone", async () => {
  await signInAs("owner");
  const ownerOnly = new Set(Object.values(OWNER_ONLY_ROUTES).flat());
  const { SIDEBAR_ROWS } = await loadJsx("src/pos/PosComponents.jsx");
  const { ACCOUNT_ROWS } = await loadJsx("src/pos/AccountSheet.jsx");
  const rows = (list) => rowsFor(list, can).map(({ route }) => route);
  const allOpen = () => {
    for (const route of Object.values(POS_ROUTES)) assert.equal(screenAllowed({ current: route }, can), true, `unlocked: ${route}`);
    assert.deepEqual(rows(SIDEBAR_ROWS), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "Customers", "SettingsProfitTools"]);
    assert.deepEqual(rows(ACCOUNT_ROWS), ["Customers", "MoreDetails", "SettingsProfitTools"]);
  };
  allOpen();
  await setLockPin(PIN);
  assert.ok(ownerOnly.size >= 30, `${ownerOnly.size} owner routes`);
  for (const route of Object.values(POS_ROUTES)) assert.equal(screenAllowed({ current: route }, can), !ownerOnly.has(route), `locked: ${route}`);
  for (const route of ["MyMoney", "WhatSells", "CustomersAndSellers", "BackupRestore","StaffAndDevices", "EditItem", "CountStock", "AddShop"]) assert.equal(screenAllowed({ current: route }, can), false, route);
  assert.equal(screenAllowed({ current: "WhoOwesYou", params: { manualDebt: true } }, can), false, "a manual debt step");
  assert.deepEqual(rows(SIDEBAR_ROWS), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyItems", "Customers", "SettingsProfitTools"]);
  assert.deepEqual(rows(ACCOUNT_ROWS), ["Customers", "SettingsProfitTools"]);
  await unlock(PIN);
  allOpen();
});

test("Undo of a sale and of a collection are refused while locked, write nothing, and work after Unlock", async () => {
  await signInAs("owner");
  const sale = await recordCashSale({ amountPesewas: 500 });
  const { debtId } = await recordCreditSale({ amountPesewas: 1000, name: "Ama" });
  const { collectionId } = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] });
  await setLockPin(PIN);
  const count = await db.transactions.count();
  await assert.rejects(undoCashSale(sale.id, { from: "strip" }), { name: "OwnerOnlyError" });
  await assert.rejects(undoCashSale(sale.id, { from: "details" }), { name: "OwnerOnlyError" });
  await assert.rejects(undoDebtCollection({ collectionId }), { name: "OwnerOnlyError" });
  assert.equal(await db.transactions.count(), count, "nothing written");
  await unlock(PIN);
  await undoCashSale(sale.id, { from: "details" });
  await undoDebtCollection({ collectionId });
  assert.equal(await db.transactions.count(), count + 2);
});

test("Your shops and Add a shop: gone while locked", async () => {
  await signInAs("owner", { shopIds: [shopId, await secondShop()] });
  const answer = async () => { const { canSwitch, canAdd } = await loadOwnerShops(); return [canSwitch, canAdd]; };
  assert.deepEqual(await answer(), [true, true]);
  await setLockPin(PIN);
  assert.deepEqual(await answer(), [false, false]);
});

// --- Point 3: the PIN and the wrong tries ---

test("Set keeps a salted hash, never the PIN, and locks; Lock again needs no PIN", async () => {
  await signInAs("owner");
  assert.equal(isLocked(), false);
  await assert.rejects(lock(), { name: "OwnerLockError", code: "noPin" });
  await assert.rejects(setLockPin("482"), TypeError);
  assert.equal(await stored(), undefined);
  await setLockPin(PIN);
  assert.equal(isLocked(), true);
  const record = await stored();
  assert.deepEqual(Object.keys(record).sort(), ["hash", "iterations", "key", "locked", "salt", "tries", "userId"]);
  assert.deepEqual([record.userId, record.locked, record.iterations, record.tries], [OWNER, true, 20_000, null]);
  assert.equal(await verifySellerPin(PIN, record), true);
  assert.equal(Object.values(record).includes(PIN), false);
  await unlock(PIN);
  assert.deepEqual([isLocked(), (await stored()).hash], [false, record.hash], "the PIN stays set");
  await lock();
  assert.deepEqual([isLocked(), (await stored()).locked], [true, true]);
  await lock();
  assert.equal(isLocked(), true);
});

test("who may lock: not a salesperson, not a shop never connected, not a signed-out owner", async () => {
  await assert.rejects(setLockPin(PIN), { code: "notOwner" }, "never connected");
  await signInAs("salesperson");
  await assert.rejects(setLockPin(PIN), { code: "notOwner" });
  await assert.rejects(lock(), { code: "notOwner" });
  await signInAs("owner");
  await logout();
  await assert.rejects(setLockPin(PIN), { code: "notOwner" }, "signed out");
  assert.deepEqual([isLocked(), await stored()], [false, undefined]);
});

test("a PIN already set is never replaced by Set: not while locked, not unlocked", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  await assert.rejects(setLockPin(OTHER_PIN), { code: "locked" });
  await unlock(PIN);
  await assert.rejects(setLockPin(OTHER_PIN), { code: "pinSet" });
  await lock();
  assert.deepEqual(await unlock(OTHER_PIN), WRONG);
  assert.deepEqual(await unlock(PIN), OK);
});

test("4 wrong PINs, then the right one: unlocked, and the count starts again", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  for (let round = 0; round < 2; round += 1) {
    for (let index = 1; index <= 4; index += 1) {
      assert.deepEqual(await unlock("0000"), WRONG, `wrong ${index}`);
      assert.equal((await stored()).tries.count, index);
    }
    assert.equal(isLocked(), true);
    assert.deepEqual(await unlock(PIN), OK);
    assert.equal(isLocked(), false);
    await lock();
  }
});

test("5 wrong PINs: a 60-second wait that refuses the right PIN, survives a reload, and ends", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  const at = 5_000_000;
  for (let index = 1; index <= 3; index += 1) assert.deepEqual(await unlock("0000", { now: at }), WRONG);
  await reload();
  assert.equal(isLocked(), true);
  assert.deepEqual(await unlock("0000", { now: at }), WRONG, "the fourth: the count survived the reload");
  assert.deepEqual(await unlock("0000", { now: at }), { status: "wait", seconds: 60 }, "the fifth");
  assert.deepEqual(await unlock(PIN, { now: at + 1 }), { status: "wait", seconds: 60 }, "the right PIN waits too");
  await reload();
  assert.deepEqual(await unlock(PIN, { now: at + 20_000 }), { status: "wait", seconds: 40 }, "the wait survived the reload");
  assert.deepEqual(await unlock(PIN, { now: at + 59_001 }), { status: "wait", seconds: 1 });
  assert.equal(isLocked(), true);
  assert.deepEqual(await unlock("0000", { now: at + 60_000 }), WRONG, "the wait ended: the count starts again at 1");
  assert.deepEqual(await unlock(PIN, { now: at + 60_000 }), OK);
  assert.equal(isLocked(), false);
});

test("several PINs typed at once each count: the right one after five wrong is refused", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  const at = 5_000_000;
  const answers = await Promise.all(Array.from({ length: 6 }, () => unlock("0000", { now: at })));
  assert.equal(answers.filter(({ status }) => status === "wrong").length, 4);
  assert.equal(answers.filter(({ status }) => status === "wait").length, 2);
  assert.deepEqual(await unlock(PIN, { now: at }), { status: "wait", seconds: 60 });
  assert.equal(isLocked(), true);
});

test("change and remove ask the current PIN, count wrong tries, and only work unlocked", async () => {
  await signInAs("owner");
  await assert.rejects(changeLockPin(PIN, OTHER_PIN), { code: "noPin" });
  await assert.rejects(removeLockPin(PIN), { code: "noPin" });
  await setLockPin(PIN);
  await assert.rejects(changeLockPin(PIN, OTHER_PIN), { code: "locked" });
  await assert.rejects(removeLockPin(PIN), { code: "locked" });
  await unlock(PIN);
  const at = 5_000_000;
  assert.deepEqual(await changeLockPin("0000", OTHER_PIN, { now: at }), WRONG);
  assert.deepEqual(await changeLockPin(PIN, OTHER_PIN, { now: at }), OK);
  assert.equal(isLocked(), false, "changing does not lock");
  await lock();
  assert.deepEqual(await unlock(PIN, { now: at }), WRONG, "the old PIN is gone");
  assert.deepEqual(await unlock(OTHER_PIN, { now: at }), OK);
  for (let index = 1; index <= 4; index += 1) assert.deepEqual(await removeLockPin("0000", { now: at }), WRONG);
  assert.deepEqual(await removeLockPin("0000", { now: at }), { status: "wait", seconds: 60 });
  assert.deepEqual(await removeLockPin(OTHER_PIN, { now: at }), { status: "wait", seconds: 60 });
  assert.deepEqual(await removeLockPin(OTHER_PIN, { now: at + 60_000 }), OK);
  assert.deepEqual([isLocked(), await stored()], [false, undefined]);
  await assert.rejects(lock(), { code: "noPin" });
});

// --- What the screens ask (lock run 3) ---

test("hasLockPin: this owner's own PIN only, locked or not; lockWaitSeconds: the wait before a PIN is typed", async () => {
  await signInAs("owner");
  assert.deepEqual([await hasLockPin(), await lockWaitSeconds()], [false, 0]);
  await setLockPin(PIN);
  assert.equal(await hasLockPin(), true);
  const at = 5_000_000;
  for (let index = 0; index < 4; index += 1) await unlock("0000", { now: at });
  assert.equal(await lockWaitSeconds({ now: at }), 0, "4 wrong tries: no wait");
  await unlock("0000", { now: at });
  assert.deepEqual([await lockWaitSeconds({ now: at }), await lockWaitSeconds({ now: at + 20_000 }), await lockWaitSeconds({ now: at + 60_000 })], [60, 40, 0]);
  await unlock(PIN, { now: at + 60_000 });
  assert.equal(await hasLockPin(), true, "unlocked, the PIN stays set");
  // u-2 signs in to a shop of their own: the PIN is not theirs.
  await signInAs("owner", { userId: "u-2", shopIds: ["another-shop"] });
  assert.equal(await hasLockPin(), false);
});

test("the app remounts when the phone locks, and only then", async () => {
  await signInAs("owner");
  let last = shopGeneration();
  const remounts = () => { const count = shopGeneration() - last; last = shopGeneration(); return count; };
  await setLockPin(PIN);
  assert.equal(remounts(), 1, "the first lock");
  await loadOwnerLock();
  await unlock("0000");
  await unlock(PIN);
  assert.equal(remounts(), 0, "a read again, a wrong PIN, Unlock");
  await lock();
  assert.equal(remounts(), 1, "Lock again");
  await lock();
  assert.equal(remounts(), 0, "already locked");
});

// --- Point 2: what it survives, what clears it ---

test("the lock survives a reload, a token refresh, a sign-out, an ended session and a shop switch", async () => {
  const second = await secondShop();
  await signInAs("owner", { shopIds: [shopId, second] });
  await setLockPin(PIN);
  const record = await stored();
  const stillLocked = async (when) => {
    assert.deepEqual([isLocked(), ownerOpen(), can("sell")], [true, false, true], when);
    assert.deepEqual(await stored(), record, `${when}: the record is untouched`);
  };
  await reload();
  await stillLocked("reload");
  await refresh();
  await stillLocked("refresh");
  await openShop(second);
  await stillLocked("another shop");
  await openShop(shopId);
  await logout();
  assert.equal(getAuthState().state, "signedOut");
  await stillLocked("sign-out");
  await reload();
  await stillLocked("signed out, then a reload");
});

test("a session the server ended leaves the lock", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  setAuthFetch(async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "invalid_refresh" }) }));
  await assert.rejects(refresh());
  assert.equal(getAuthState().state, "signedOut");
  assert.deepEqual([isLocked(), ownerOpen(), (await stored()).locked], [true, false, true]);
});

test("a fresh sign-in by the same person unlocks and forgets the PIN; a refused or failed one does not", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  setAuthFetch(async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "invalid_credentials" }) }));
  await assert.rejects(login({ phone: "0244123456", pin: "111111" }));
  assert.deepEqual([isLocked(), getAuthState().state], [true, "signedIn"], "a wrong account PIN leaves both");
  await signInAs("owner");
  assert.deepEqual([isLocked(), ownerOpen(), await stored()], [false, true, undefined]);
  await assert.rejects(lock(), { code: "noPin" }, "the PIN is forgotten");
  await reload();
  assert.equal(isLocked(), false);
});

test("a sign-in by another person leaves the lock, and that person can neither lock over it nor replace the PIN", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  const record = await stored();
  // u-2 signs in to a shop of their own; this shop's data is another person's (src/db/shopOpener.js).
  await signInAs("owner", { userId: "u-2", shopIds: ["another-shop"] });
  assert.equal(getAuthState().userId, "u-2");
  assert.deepEqual([isLocked(), ownerOpen(), await stored()], [true, false, record]);
  await assert.rejects(setLockPin(OTHER_PIN), { code: "locked" });
  assert.deepEqual(await unlock(PIN), OK);
  // Unlocked, u-2 may set a PIN of their own but not lock with one they could never recover.
  await assert.rejects(lock(), { code: "noPin" });
  await setLockPin(OTHER_PIN);
  assert.equal((await stored()).userId, "u-2");
});

test("backup: no restore and no export while locked, and a file never carries the lock", async () => {
  await signInAs("owner");
  await setLockPin(PIN);
  await unlock(PIN);
  const { salt, hash } = await stored();
  const text = JSON.stringify(await buildBackup());
  for (const secret of [OWNER_LOCK_KEY, salt, hash]) assert.equal(text.includes(secret), false, secret);
  const file = { text: async () => text };
  await lock();
  await assert.rejects(buildBackup(), { name: "OwnerOnlyError" });
  await assert.rejects(importDatabaseFromJson(file), { name: "OwnerOnlyError" });
  await unlock(PIN);
  await importDatabaseFromJson(file);
  assert.equal((await stored()).hash, hash, "a restore leaves the lock record");
});

// --- Point 2: read before the first render ---

test("locked until it is read; the app's start has read it when the shop opens", async () => {
  await signInAs("owner");
  resetOwnerLockMemory();
  assert.deepEqual([isLocked(), ownerOpen(), can("sell")], [true, false, true], "a shop open and nothing read");
  await loadOwnerLock();
  assert.deepEqual([isLocked(), ownerOpen()], [false, true]);

  // What the first screen would see: the moment the shop is open.
  async function atFirstRender() {
    let first = null;
    const stop = subscribeShop(() => { if (getShopState().shopId) first ??= [isLocked(), ownerOpen()]; });
    await reload();
    stop();
    return first;
  }
  assert.deepEqual(await atFirstRender(), [false, true], "no lock: open at once");
  await setLockPin(PIN);
  assert.deepEqual(await atFirstRender(), [true, false], "locked: closed at once");
  await unlock(PIN);
  assert.deepEqual(await atFirstRender(), [false, true], "a PIN set, unlocked");
});

test("a failed read is locked, until a read works; a damaged record is locked", async () => {
  await signInAs("owner");
  assert.equal(isLocked(), false);
  const warn = console.warn;
  console.warn = () => {};
  const table = appDb.meta;
  const get = table.get;
  table.get = (key, ...rest) => (key === OWNER_LOCK_KEY ? Promise.reject(new Error("no read")) : get.call(table, key, ...rest));
  try {
    await loadOwnerLock();
    assert.deepEqual([isLocked(), ownerOpen(), can("sell")], [true, false, true]);
    await closeShop();
    assert.equal(isLocked(), true, "with no shop open too");
    await startShops();
    assert.equal(ownerOpen(), false, "the shop still opens, locked");
  } finally {
    delete table.get;
    console.warn = warn;
  }
  await loadOwnerLock();
  assert.deepEqual([isLocked(), ownerOpen()], [false, true]);
  await appDb.meta.put({ key: OWNER_LOCK_KEY, userId: OWNER });
  await loadOwnerLock();
  assert.equal(isLocked(), true, "a record that does not say unlocked");
});

// --- Two tabs: a second copy of the module on the same phone's database ---

test("two tabs: a lock and an unlock in one reach the other by message", async () => {
  await signInAs("owner");
  const tab = await loadJsx("src/sync/ownerLock.js", { TAB: "message" });
  await tab.loadOwnerLock();
  assert.equal(tab.isLocked(), false);
  let told = 0;
  const stop = tab.subscribeOwnerLock(() => { told += 1; });
  await setLockPin(PIN);
  await waitFor(() => tab.isLocked(), "the other tab locks");
  assert.equal(told, 1);
  assert.deepEqual(await tab.unlock(PIN), OK);
  await waitFor(() => !isLocked(), "this tab unlocks");
  assert.equal(ownerOpen(), true);
  stop();
});

test("no BroadcastChannel: the other tab reads the lock again when it gets the focus", async () => {
  await signInAs("owner");
  const channel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  const focus = [];
  globalThis.window = { addEventListener: (type, listener) => { if (type === "focus") focus.push(listener); } };
  delete globalThis.BroadcastChannel;
  try {
    const tab = await loadJsx("src/sync/ownerLock.js", { TAB: "focus" });
    await tab.loadOwnerLock();
    await tab.loadOwnerLock();
    assert.equal(focus.length, 1, "one listener, however often it is read");
    await setLockPin(PIN);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(tab.isLocked(), false, "no message came");
    focus[0]();
    await waitFor(() => tab.isLocked(), "locked after the focus");
    await unlock(PIN);
    focus[0]();
    await waitFor(() => !tab.isLocked(), "unlocked after the focus");
  } finally {
    delete globalThis.window;
    Object.defineProperty(globalThis, "BroadcastChannel", channel);
  }
});

// --- Point 8: a delivery saved while locked keeps its cost ---

test("a delivery saved while locked keeps the item's cost; a typed cost is refused; a salesperson's account saves none", async () => {
  const rice = product({ name: "Rice", trackStock: true, defaultPricePesewas: 500, cost_price_pesewas: 300 });
  await db.products.add(rice);
  const arrived = async (line = {}) => (await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 2000, ...line }] }))[0];
  await signInAs("owner");
  assert.equal((await arrived()).unitCostPesewas, 300, "unlocked");
  await setLockPin(PIN);
  assert.deepEqual([isLocked(), can("set_costs"), can("receive_stock")], [true, false, true]);
  assert.equal((await arrived()).unitCostPesewas, 300, "locked: the cost is saved");
  await assert.rejects(arrived({ unitCostPesewas: 250 }), { name: "OwnerOnlyError" });
  assert.equal((await db.products.get(rice.id)).cost_price_pesewas, 300);

  resetAuthMemory();
  await rememberShopAccounts([shopId], { userId: OWNER, role: "salesperson" }, { replace: true });
  assert.equal("unitCostPesewas" in (await arrived()), false, "a salesperson's account: no cost, as before");
});
