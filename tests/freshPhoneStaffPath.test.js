import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// B1 Fresh-phone staff path (Option A, decided 5 Dec 2026): a salesperson an owner added opens StoreKeeper
// on a fresh phone and finds Sign in at once; the server decides the flow. Through the real PosApp where
// a screen is reached by tapping.

const nodes = (tree) => [...walk(tree)];
const byData = (tree, name) => nodes(tree).find((node) => node.props?.[name] !== undefined) ?? null;

// --- 1. First-run screen (21): the outlined Sign in button and its grey line ---

const SIGN_IN_21 = /^Already have an account\?\sSign\sin$/;

async function firstRun() {
  const { m, shopId } = await freshShop();
  await m.preferences.setPreference("posSetupCompleted", false);
  const app = await openAs(m, shopId, "owner");
  return { m, shopId, app };
}

test("21: Already have an account? Sign in is an outlined button with one grey line under it", async () => {
  const { app } = await firstRun();
  assert.equal(app.route, "HowDoYouWantToSell");
  const button = app.button(SIGN_IN_21);
  assert.equal(button.props["data-look"], "other", "the outlined button look, not a text link");
  assert.match(button.props.className, /min-h-\[52px\]/);
  assert.match(button.props.className, /\bw-full\b/);
  const helper = byData(app.view.tree, "data-setup-sign-in-helper");
  assert.equal(textOf(helper), "Added by a shop owner? Use the number and temporary PIN they gave you.");
  assert.match(helper.props.className, /text-\[15px\]/);
  assert.match(helper.props.className, /text-\[#475569\]/);
  assert.equal(button.props["aria-describedby"], helper.props.id, "the line describes the button");
  const order = nodes(app.view.tree).map((node) => (node === button ? "button" : node === helper ? "helper" : node.type === "button" && textOf(node) === "Continue" ? "continue" : null)).filter(Boolean);
  assert.deepEqual(order, ["continue", "button", "helper"], "under Continue, the line under the button");
  assert.doesNotMatch(app.text(), /Already use StoreKeeper/);
  app.restoreConsole();
});

test("21: the button opens Sign in (74); Back returns to the first-run screen", async () => {
  const { app } = await firstRun();
  await app.tap(SIGN_IN_21);
  assert.equal(app.route, "SignIn");
  await app.tap("Back");
  assert.equal(app.route, "HowDoYouWantToSell");
  assert.ok(app.button(SIGN_IN_21), "the first-run screen again");
  app.restoreConsole();
});

// --- 2. Sign in (74): one note for owner and staff ---

test("74: the note says how to sign in, with the temporary PIN for someone an owner added", async () => {
  const { app } = await firstRun();
  await app.tap(SIGN_IN_21);
  const note = byData(app.view.tree, "data-auth-intro");
  assert.equal(textOf(note), "Sign in with your phone number and PIN. If a shop owner added you, use the temporary PIN they gave you. You will choose your own PIN next.");
  assert.doesNotMatch(app.text(), /copy your shop here/);
  app.restoreConsole();
});

// --- 3. A salesperson's sign-in on a fresh phone: salesperson Home, no local shop, no owner screens ---
// Only checked here: the parked-local-shop rules (wiring 90, 91) are already built.

// The phone's local shop as start-up made it (filled by `fill`), the account's shop beside it as the join
// leaves it, then the salesperson's sign-in.
async function salespersonSignsIn({ setupDone, fill = async () => {} }) {
  const { m, shopId: localId } = await freshShop();
  await m.preferences.setPreference("posSetupCompleted", setupDone);
  await fill(m);
  const server = await m.shops.createShop("Adum Stores", { now: Date.now() + 1000 });
  await m.shops.openShop(localId);
  await m.rememberShopAccounts([server.id], { userId: "u-9", role: "salesperson" }, { replace: true });
  const result = await m.afterSignIn({ shopIds: [server.id] }, { join: async () => {} });
  return { m, localId, serverId: server.id, result };
}

const OWNER_SCREENS = ["MyMoney", "SpentMoney", "HowDoYouWantToSell", "WhatDoYouSell", "YouOweSuppliers"];

async function neverOwnerScreens(app) {
  for (const route of OWNER_SCREENS) {
    await app.goHome();
    const node = nodes(app.view.tree).find((entry) => typeof entry.props?.onNavigate === "function" && !/Nav$|^SideRow$/.test(entry.type?.name ?? ""));
    node.props.onNavigate(route, {});
    await app.settle();
    assert.equal(app.route, "Home", `${route}: sent Home`);
  }
  await app.tap("Open menu");
  const rows = nodes(app.drawer()).filter((node) => node.type === "button").map((node) => textOf(node));
  assert.equal(rows.some((row) => /^My money/.test(row)), false, "no My money in the Menu");
  assert.equal(rows.some((row) => /Money spent/.test(row)), false, "no Money spent in the Menu");
  await app.tap("Close menu");
}

test("3: fresh phone, sign-in straight from 21: the empty local shop is gone, the salesperson starts on Home", async () => {
  const { m, localId, serverId, result } = await salespersonSignsIn({ setupDone: false });
  assert.equal(result.opened, serverId);
  assert.equal(result.replaced, localId, "the untouched local shop is removed silently");
  assert.deepEqual((await m.shops.listShops()).map((shop) => shop.id), [serverId], "no local shop is left on the phone");
  const app = await openAs(m, serverId, "salesperson");
  assert.equal(app.route, "Home", "no first-run setup");
  assert.equal(byData(app.view.tree, "data-local-records-note"), null, "nothing parked, no note");
  await neverOwnerScreens(app);
  app.restoreConsole();
});

test("3: Continue tapped earlier and a sale made: the shop is parked with its records, the salesperson never sees it", async () => {
  const { m, localId, serverId, result } = await salespersonSignsIn({ setupDone: true, fill: (m) => m.sales.recordCashSale({ amountPesewas: 700 }) });
  assert.equal(result.opened, serverId);
  assert.equal(result.parked, localId, "kept, parked: never deleted silently");
  const kept = await m.appDb.shops.get(localId);
  assert.equal(kept.parked, true);
  assert.deepEqual(kept.beforeNote, { items: 0, sales: 1 }, "the sale is counted for the note");
  const app = await openAs(m, serverId, "salesperson");
  assert.equal(app.route, "Home");
  assert.ok(byData(app.view.tree, "data-local-records-note"), "the note (91) says records stay on the phone");
  await neverOwnerScreens(app);
  assert.equal(m.shops.currentShopId(), serverId, "the parked shop is never opened");
  app.restoreConsole();
});

test("3: Continue tapped earlier with no records: removed silently, nothing to lose", async () => {
  const { m, localId, serverId, result } = await salespersonSignsIn({ setupDone: true });
  assert.equal(result.replaced, localId);
  assert.equal(result.parked, null);
  assert.deepEqual((await m.shops.listShops()).map((shop) => shop.id), [serverId]);
});
