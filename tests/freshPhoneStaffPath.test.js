import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, openAs } from "./helpers/roleApp.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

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
  assert.match(helper.props.className, /\btext-helper\b/, "a 13px helper line (wide_v2, 23 Dec 2026)");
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
    app.expectAtStart(`${route}: sent to the start`);
  }
  await app.openMenu();
  const rows = nodes(app.drawer()).filter((node) => node.type === "button").map((node) => textOf(node));
  assert.equal(rows.some((row) => /^My money/.test(row)), false, "no My money in the account sheet");
  assert.equal(rows.some((row) => /Money spent/.test(row)), false, "no Money spent in the account sheet");
  await app.tap("Close menu");
  await app.toHome();
  assert.equal(app.text().includes("My money"), false, "no My money on the Money tab");
}

test("3: fresh phone, sign-in straight from 21: the empty local shop is gone, the salesperson starts on Home", async () => {
  const { m, localId, serverId, result } = await salespersonSignsIn({ setupDone: false });
  assert.equal(result.opened, serverId);
  assert.equal(result.replaced, localId, "the untouched local shop is removed silently");
  assert.deepEqual((await m.shops.listShops()).map((shop) => shop.id), [serverId], "no local shop is left on the phone");
  const app = await openAs(m, serverId, "salesperson");
  app.expectAtStart("no first-run setup");
  assert.notEqual(app.route, "HowDoYouWantToSell", "no first-run setup");
  await app.toHome();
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
  app.expectAtStart();
  await app.toHome();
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

// --- 4, 5. Sign-in wording: the network notice and the generic red line ---

const URL = "http://sync.test";

// From 21 to 74, the number and PIN typed and Sign in pressed, the server answering with `reply`
// ([status, body], or a thrown error for no answer).
async function signInAnswered(reply) {
  const { m, app } = await firstRun();
  await m.setApiUrl(URL);
  m.setAuthFetch(async () => {
    if (reply instanceof Error) throw reply;
    const [status, body] = reply;
    return { ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) };
  });
  await app.tap(SIGN_IN_21);
  nodes(app.view.tree).find((node) => node.type === "input" && node.props.type === "tel").props.onChange({ target: { value: "0244123456" } });
  await app.settle();
  nodes(app.view.tree).find((node) => node.type === "input" && node.props.inputMode === "numeric").props.onChange({ target: { value: "482913" } });
  await app.settle();
  await nodes(app.view.tree).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await app.settle();
  return { m, app };
}

const OFFLINE_74 = "Could not reach the server. Check your connection and try again.";

test("4: no answer on Sign in: the amber notice asks to check the connection", async () => {
  for (const reply of [new TypeError("Failed to fetch"), [503, undefined]]) {
    const { m, app } = await signInAnswered(reply);
    const notice = byData(app.view.tree, "data-auth-notice");
    assert.equal(textOf(notice), OFFLINE_74);
    assert.equal(byData(app.view.tree, "data-auth-error"), null, "never red");
    assert.doesNotMatch(app.text(), /Try again when you are online/);
    // Only that notice changed: the helper under Sign in and the payment check keep their words.
    assert.match(app.text(), /No internet\? Selling still works\. Sign in when you are online\./);
    assert.equal(m.posText("auth.offline"), OFFLINE_74);
    app.restoreConsole();
  }
  const { VERIFY_UNAVAILABLE_MESSAGE } = await import("../src/db/subscriptionPayments.js");
  assert.equal(VERIFY_UNAVAILABLE_MESSAGE, "Could not check the payment. Try again when you are online.");
});

const REMOVED = "If you were removed from this shop, ask your owner.";

test("5: wrong phone or PIN on Sign in: the red line, and under it the line for someone removed", async () => {
  const { app } = await signInAnswered([401, { error: "invalid_credentials" }]);
  const line = byData(app.view.tree, "data-auth-error");
  assert.match(textOf(line), /^Check the number and PIN, or try again in 15 minutes\./);
  const note = byData(line, "data-auth-wrong-note");
  // Wiring 74 COLOUR (12 Dec 2026): the second line is in the same alert region, in the dark body
  // colour, not red (before, it was a block inside the red line).
  assert.equal(textOf(note), REMOVED, "a second line in the same alert region");
  assert.match(note.props.className, /text-\[#0F172A\]/);
  assert.doesNotMatch(note.props.className, /B91C1C|rose|status-red|status-error/);
  app.restoreConsole();
});

test("5: not on the rate-limited, phone-used-by-other or no-answer lines", async () => {
  for (const reply of [[429, { error: "too_many_attempts" }], [400, { error: "phone_used_by_other" }], new TypeError("Failed to fetch")]) {
    const { app } = await signInAnswered(reply);
    assert.doesNotMatch(app.text(), /removed from this shop/, JSON.stringify(reply));
    app.restoreConsole();
  }
  // The other screens that show the wrong line (77, 78, New recovery code) keep it alone.
  const { AuthFailureLine } = await loadJsx("src/pos/AuthForm.jsx");
  const plain = render({ type: AuthFailureLine, props: { failure: { kind: "wrong" }, id: "x", refused: "auth.refused.pin" } });
  assert.equal(textOf(plain.tree), "Check the number and PIN, or try again in 15 minutes.");
  const used = render({ type: AuthFailureLine, props: { failure: { kind: "phoneUsedByOther" }, id: "x", refused: "auth.refused.signIn", wrongNote: "auth.removedAskOwner" } });
  assert.doesNotMatch(textOf(used.tree), /removed/);
  const locked = render({ type: AuthFailureLine, props: { failure: { kind: "tooManyAttempts" }, id: "x", refused: "auth.refused.signIn", wrongNote: "auth.removedAskOwner" } });
  assert.doesNotMatch(textOf(locked.tree), /removed/);
});

// --- 7. Salesperson Menu: the shop name and the person's name, no date ---

const WEEKDAY_DATE = /(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d\d\/\d\d\/\d{4}/;

// The person-and-shop row of the account sheet (layout_v2 point 4); it has no date.
async function menuBlock(app) {
  await app.openMenu();
  return nodes(app.drawer()).find((node) => node.props?.["data-account-row"] === "shop");
}

test("7: a signed-in salesperson's Menu shows the shop name and their name, no date", async () => {
  const { m, shopId } = await freshShop();
  await m.shops.saveShopName("Adum Stores");
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 9e8, userId: "u-9", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "ama owusu" });
  await m.loadAuth();
  assert.equal(m.getAuthState().name, "ama owusu");
  const app = await openAs(m, shopId, "salesperson");
  const block = await menuBlock(app);
  assert.match(textOf(block), /Adum Stores/);
  assert.equal(textOf(byData(block, "data-account-person")), "Ama Owusu", "the name the session brought");
  // sweep_30b point 7: "the account button shows the first name only"; its accessible name keeps the whole name.
  assert.equal(textOf(app.accountButton()), "Ama", "the account button in the header shows the first name");
  assert.equal(app.accountButton().props["aria-label"], "Ama Owusu", "its accessible name is the same whole name");
  assert.doesNotMatch(textOf(block), WEEKDAY_DATE, "no date");
  app.restoreConsole();
});

test("7: a salesperson with no name in the session sees no date either; the owner keeps the date", async () => {
  const { m, shopId } = await freshShop();
  let app = await openAs(m, shopId, "salesperson");
  let block = await menuBlock(app);
  assert.equal(byData(block, "data-account-role") , null, "no name: the role alone is the person line");
  assert.doesNotMatch(textOf(block), WEEKDAY_DATE);
  app.restoreConsole();
  app = await openAs(m, shopId, "owner");
  block = await menuBlock(app);
  assert.doesNotMatch(textOf(block), WEEKDAY_DATE, "the account sheet shows no date for anyone");
  assert.equal(byData(block, "data-account-person"), null, "nobody signed in: the shop alone");
  app.restoreConsole();
});

// --- 8. Staff and devices (82): a shared phone's row has no chevron until a salesperson signed in there ---

// 82 for a signed-in owner, the server listing this phone and `others` (devices as GET /v1/devices sends).
async function staffList({ thisPhone = {}, others = [] }) {
  const s = await loadJsx("tests/helpers/sellerOwnerEntry.js");
  s.stopShopSync();
  await s.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== s.appDb.name) await Dexie.delete(name);
  for (const table of s.appDb.tables) await table.clear();
  s.resetAuthMemory();
  await s.setApiUrl("http://fake.test");
  await s.startShops();
  const shopId = s.currentShopId();
  const { deviceId } = await s.getDevice();
  const session = { userId: "me", role: "owner", shopIds: [shopId] };
  const routes = {
    "POST /v1/auth/refresh": () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, ...session }],
    [`GET /v1/shops/${shopId}/staff`]: () => [200, [{ userId: "u-2", name: "kofi", phone: "+233208765432", role: "salesperson", devices: [] }]],
    "GET /v1/devices": () => [200, [{ id: deviceId, name: "x", lastSeenAt: 3, revokedAt: null, shared: false, users: [{ userId: "me", userName: "Ama", role: "owner" }], ...thisPhone }, ...others]]
  };
  s.setAuthFetch(async (url, init) => {
    const [status, reply] = routes[`${init.method} ${new globalThis.URL(url).pathname}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => JSON.stringify(reply) };
  });
  await s.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, phone: "+233244123456", ...session });
  await s.rememberShopAccounts([shopId], session, { replace: true });
  await s.loadAuth();
  const opened = [];
  const view = render({ type: s.StaffAndDevices, props: { onBack() {}, onNavigate: (route, params) => opened.push([route, params]) } }, { unmount: true });
  const end = Date.now() + 10_000;
  while (!nodes(view.tree).some((node) => node.props?.["data-staff-list"] === "staff-phones")) {
    assert.ok(Date.now() < end, `82 loaded: ${textOf(view.tree)}`);
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
  const phoneRows = nodes(nodes(view.tree).find((node) => node.props?.["data-staff-list"] === "staff-phones")).filter((node) => node.props?.["data-staff-row"] !== undefined);
  return { phoneRows, opened };
}

const chevronOf = (row) => byData(row, "data-staff-chevron");
const ownerOnly = [{ userId: "me", userName: "Ama", role: "owner" }];
const kofi = [{ userId: "u-2", userName: "kofi", role: "salesperson" }];

test("8: a shared phone nobody but the owner signed in on: no chevron, the row still opens 89", async () => {
  const { phoneRows, opened } = await staffList({ others: [{ id: "d-2", name: "x", lastSeenAt: 2, revokedAt: null, shared: true, users: ownerOnly }] });
  const shared = phoneRows.find((row) => /^Shared phone/.test(row.props["aria-label"] ?? ""));
  assert.equal(chevronOf(shared), null, "no chevron yet");
  assert.equal(shared.type, "button", "still the whole row to tap");
  shared.props.onClick();
  assert.equal(opened[0][0], "StaffPhone");
});

test("8: once a salesperson signed in on the shared phone the chevron shows; phones not shared keep theirs", async () => {
  const { phoneRows } = await staffList({
    others: [
      { id: "d-2", name: "x", lastSeenAt: 2, revokedAt: null, shared: true, users: kofi },
      { id: "d-3", name: "x", lastSeenAt: 1, revokedAt: null, shared: false, users: ownerOnly }
    ]
  });
  assert.equal(phoneRows.length, 3);
  for (const row of phoneRows) assert.ok(chevronOf(row), `${row.props["aria-label"]}: chevron`);
});

test("8: this phone, shared, with only the owner signed in: no chevron either", async () => {
  const { phoneRows } = await staffList({ thisPhone: { shared: true } });
  const mine = phoneRows.find((row) => /^This phone/.test(row.props["aria-label"] ?? ""));
  assert.ok(mine, phoneRows.map((row) => row.props["aria-label"]).join(" | "));
  assert.equal(chevronOf(mine), null);
});

// --- 6. Staff and devices (82), signed out: Sign in is full width on phone ---
// Never signed in, no server: 82 says to sign in (staff.js). The pixel widths are in the Edge test.

for (const width of [undefined, 1280]) {
  test(`6: 82 signed out, ${width ?? "phone"}: the Sign in button is ${width ? "240px at most" : "full width"}`, async () => {
    const { m, shopId } = await freshShop();
    const app = await openAs(m, shopId, "owner", { width });
    const node = nodes(app.view.tree).find((entry) => typeof entry.props?.onNavigate === "function" && !/Nav$|^SideRow$/.test(entry.type?.name ?? ""));
    node.props.onNavigate("StaffAndDevices", {});
    await app.settle();
    assert.match(app.text(), /Sign in to your shop to see your staff\./);
    const button = byData(app.view.tree, "data-staff-sign-in");
    const classes = button.props.className.split(/\s+/);
    assert.ok(classes.includes("w-full"));
    assert.equal(classes.includes("max-w-[240px]"), Boolean(width));
    await app.tap("Sign in");
    assert.equal(app.route, "SignIn");
    app.restoreConsole();
  });
}
