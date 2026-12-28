import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { saveShopName } from "../src/db/shops.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { POS_ROUTES } from "../src/pos/routes.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// layout_v2 point 4 (17 Dec 2026): the account sheet replaces the Menu drawer 23 (it replaces menuNavigation.test.js).
// It opens over the current page from the account button: no history entry, the sale draft kept; Close (X), a tap
// on the dimmed page, Escape and the phone's Back close it. Rows: the person and the shop, Settings, Sign out or Sign
// in. It never lists Home, Today’s transactions, My money or Items. Driven through the real PosApp and AccountSheet.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

globalThis.localStorage ??= (() => {
  const store = new Map();
  return { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key), clear: () => store.clear() };
})();

// A document that keeps its keydown listeners, so Escape and Tab reach the sheet.
const keyListeners = new Set();
globalThis.document = {
  visibilityState: "visible",
  activeElement: null,
  addEventListener(type, listener) { if (type === "keydown") keyListeners.add(listener); },
  removeEventListener(type, listener) { if (type === "keydown") keyListeners.delete(listener); }
};
function press(key, shiftKey = false) {
  const event = { key, shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  for (const listener of [...keyListeners]) listener(event);
  return event;
}

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  keyListeners.clear();
  localStorage.clear();
  await saveShopName("Ama Stores");
  await setPreference("posSetupCompleted", true);
});

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

const snapshot = (app) => JSON.stringify({ current: app.state.current, params: app.state.params, history: app.state.history, draft: app.saleDraft });
const sheetRoot = (app) => [...walk(app.view.tree)].find((node) => node.props?.["data-account-sheet"] !== undefined);
const scrim = (app) => [...walk(sheetRoot(app))].find((node) => node.type === "div" && node.props?.["aria-hidden"] === "true" && typeof node.props.onClick === "function");
const rows = (app) => [...walk(app.drawer())].filter((node) => node.props?.["data-account-row"] !== undefined);
const browserEntries = () => window.history.entries.length;

// 15 with a typed amount: the sale draft the sheet must never touch.
async function sellDraft(app) {
  await app.sellByAmount();
  await app.keys(["1", "2", "5"]);
  assert.equal(app.route, "Sell");
  assert.match(app.text(), /125/);
}

test("the account button is after the shop name and the status; it has no Menu word", async () => {
  const app = await open();
  const header = [...walk(app.view.tree)].find((node) => node.type === "header");
  const order = [...walk(header)].filter((node) => node.props?.["data-header-shop"] !== undefined || node.props?.["data-account-button"] !== undefined).map((node) => (node.props["data-account-button"] !== undefined ? "account" : "shop"));
  assert.deepEqual(order, ["shop", "account"]);
  assert.equal(app.accountButton().props["aria-haspopup"], "dialog");
  assert.equal(app.accountButton().props["aria-expanded"], false);
});

test("a dialog named Menu, over the page, dimmed; rows at least 56px: the person and shop, More details, Settings, Sign in", async () => {
  const app = await open();
  await app.openMenu();
  const sheet = app.drawer();
  assert.equal(sheet.props.role, "dialog");
  assert.equal(String(sheet.props["aria-modal"]), "true");
  assert.match(sheetRoot(app).props.className, /fixed inset-0 z-40/);
  assert.deepEqual(rows(app).map((node) => node.props["data-account-row"]), ["shop", "Customers", "MoreDetails", "SettingsProfitTools", "sign-in"]);
  for (const row of rows(app)) assert.match(row.props.className, /min-h-14/, `${row.props["data-account-row"]}: 56px or more`);
  assert.match(textOf(rows(app)[0]), /Ama Stores/, "the shop");
  assert.equal(app.accountButton().props["aria-expanded"], true);
});

test("the Customers row has its short line, in the helper style of the other rows", async () => {
  const app = await open();
  await app.openMenu();
  const row = rows(app).find((node) => node.props["data-account-row"] === "Customers");
  assert.equal(textOf(row).replace(/\s+/g, " ").trim(), "Customers People you sell to");
  const line = (route) => [...walk(rows(app).find((node) => node.props["data-account-row"] === route))].find((node) => node.props?.["data-account-detail"] !== undefined).props.className;
  assert.equal(line("Customers"), line("MoreDetails"));
});

test("the sheet never lists Home, Today’s transactions, My money or Items", async () => {
  const app = await open();
  await app.openMenu();
  const words = textOf(app.drawer());
  for (const word of ["Home", "Today’s transactions", "My money", "Items"]) assert.equal(words.includes(word), false, word);
});

const CLOSERS = {
  "the X": (app) => app.tap("Close menu"),
  "a tap on the dimmed page": async (app) => { scrim(app).props.onClick(); return app.settle(); },
  "Escape": async (app) => { assert.equal(press("Escape").defaultPrevented, true); return app.settle(); },
  "the phone's Back": (app) => app.phoneBack()
};

for (const [name, close] of Object.entries(CLOSERS)) {
  test(`open, then close with ${name}: 15 and its sale draft are exactly as they were, no history entry`, async () => {
    const app = await open();
    await sellDraft(app);
    const before = snapshot(app);
    const shown = app.text();
    await app.openMenu();
    assert.ok(app.drawer(), "open");
    assert.equal(snapshot(app), before, "opening is not navigation: route, params, history and the draft untouched");
    await close(app);
    assert.equal(app.drawer(), null, "closed");
    assert.equal(snapshot(app), before);
    assert.equal(app.text(), shown, "the page shows the same draft");
  });

  test(`on Sell with nothing behind, ${name} closes the sheet and stays in the app`, async () => {
    const app = await open();
    await app.openMenu();
    await close(app);
    assert.equal(app.drawer(), null);
    app.expectAtStart();
    assert.deepEqual(app.state.history, []);
  });
}

test("opening and closing many times adds no in-app entry and no browser entry", async () => {
  const app = await open();
  await sellDraft(app);
  const before = snapshot(app);
  const entries = browserEntries();
  for (let index = 0; index < 5; index += 1) {
    await app.openMenu();
    await app.tap("Close menu");
  }
  assert.equal(snapshot(app), before);
  assert.ok(browserEntries() <= entries + 1, "at most one browser entry (the guard that lets the phone's Back close the sheet)");
});

for (const [how, back] of [["Back", (app) => app.tap(/Back$/)], ["the phone's Back", (app) => app.phoneBack()]]) {
  test(`15 > account sheet > Settings > ${how} returns to 15 with its sale draft (not to the sheet)`, async () => {
    const app = await open();
    await sellDraft(app);
    const before = snapshot(app);
    const shown = app.text();
    await app.menuRow("Settings");
    assert.equal(app.drawer(), null, "choosing a row closes the sheet");
    assert.equal(app.route, "SettingsProfitTools");
    assert.equal(app.state.history.length, JSON.parse(before).history.length + 1, "one screen pushed on 15");
    await back(app);
    assert.equal(app.drawer(), null, "the sheet does not come back");
    assert.equal(snapshot(app), before);
    assert.equal(app.text(), shown);
  });
}

test("the row for the page already showing only closes the sheet", async () => {
  const app = await open();
  await app.menuRow("Settings");
  const before = snapshot(app);
  await app.menuRow("Settings");
  assert.equal(app.drawer(), null);
  assert.equal(snapshot(app), before);
});

test("focus: moves to Close when the sheet opens; Tab and Shift+Tab stay inside; Escape closes", async () => {
  const { default: AccountSheet } = await loadJsx("src/pos/AccountSheet.jsx");
  const fakeElement = (name, log) => ({ name, focus() { log.push(name); globalThis.document.activeElement = this; } });
  const log = [];
  let closes = 0;
  const view = render({ type: AccountSheet, props: { current: "Sell", shopName: "Shop", onClose: () => { closes += 1; }, onChoose() {} } });
  const close = [...walk(view.tree)].find((node) => node.props?.["aria-label"] === "Close menu");
  const panel = [...walk(view.tree)].find((node) => node.type === "aside");
  const first = fakeElement("close", log);
  const last = fakeElement("settings", log);
  const inside = new Set([first, last]);
  close.props.ref.current = first;
  panel.props.ref.current = { querySelectorAll: () => [first, last], contains: (element) => inside.has(element) };
  flushEffects(view, { tracked: true });
  assert.deepEqual(log, ["close"], "focus moved into the sheet");
  globalThis.document.activeElement = last;
  assert.equal(press("Tab").defaultPrevented, true);
  assert.equal(globalThis.document.activeElement, first, "Tab on the last goes to the first");
  assert.equal(press("Tab", true).defaultPrevented, true);
  assert.equal(globalThis.document.activeElement, last, "Shift+Tab on the first goes to the last");
  press("Escape");
  assert.equal(closes, 1);
});

test("the Menu drawer is gone: PosApp draws AccountSheet, on the phone layout only", () => {
  assert.equal(POS_ROUTES.Menu, undefined);
  const app = read("src/pos/PosApp.jsx");
  assert.match(app, /\{!layout\.wide && menuOpen && <AccountSheet/);
  assert.doesNotMatch(app, /MenuDrawer/);
});
