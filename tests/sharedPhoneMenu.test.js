import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 23 and 47 (7 Dec 2026): on a phone shared by several sellers the Sign out dialog says so and
// the Menu block has no Sign out. The real browser part is sharedPhoneMenuEdge.test.js.

const URL = "http://localhost:8080";
const fixture = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));
const SELLERS = [{ userId: "u-9", name: "kofi", pinSet: false }];

let app;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const setOnline = (onLine) => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine } });

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signedInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.resetSellerListMemory();
  app.takeNotice();
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture.response.userId });
});

afterEach(() => {
  app.stopShopSync();
  Object.defineProperty(globalThis, "navigator", realNavigator);
});

async function signedIn(extra = {}) {
  app.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { ...fixture.response, accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 9_000_000, shopIds: [app.currentShopId()], name: "ama mensah", role: "salesperson", ...extra } : undefined;
    return { ok: true, status: login ? 200 : 204, text: async () => (reply ? JSON.stringify(reply) : "") };
  });
  await app.login({ phone: "0244123456", pin: "482913" });
  setOnline(true);
}

// The owner's switch and the list as kept on this phone.
const share = (sellers = SELLERS) => app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers });

const nodes = (view) => [...walk(view.tree)];
const button = (view, name) => nodes(view).find((node) => node.type === "button" && textOf(node) === name);
const dialogText = () => {
  const view = render({ type: app.SignOutDialog, props: { onStay() {}, onSignedOut() {} } });
  const body = nodes(view).find((node) => node.props?.id === "sign-out-text");
  return { view, lines: nodes({ tree: body }).filter((node) => node.type === "p").map(textOf) };
};

const TEXT = "Unsent records stay on this phone.";
const OTHERS = "Other sellers use it too.";
const OFFLINE = "You are offline. Signing in again needs internet.";

test("47: not shared, the one line; the title names the person; Stay has the focus", async () => {
  await signedIn();
  const { view, lines } = dialogText();
  assert.match(textOf(view.tree), /Sign out Ama Mensah\?/);
  assert.deepEqual(lines, [TEXT]);
  assert.equal(button(view, "Stay signed in").props.autoFocus, true);
  assert.ok(button(view, "Sign out"));
});

test("47: shared, the second line; offline, the third", async () => {
  await signedIn();
  await share();
  assert.deepEqual(dialogText().lines, [TEXT, OTHERS]);
  setOnline(false);
  assert.deepEqual(dialogText().lines, [TEXT, OTHERS, OFFLINE]);
});

test("47: offline and not shared; the switch on with nobody on the list is not shared", async () => {
  await signedIn();
  setOnline(false);
  assert.deepEqual(dialogText().lines, [TEXT, OFFLINE]);
  await share([]);
  assert.deepEqual(dialogText().lines, [TEXT, OFFLINE]);
});

// The three places of the Menu block.
const SHEET = () => ({ type: app.AccountSheet, props: { current: "Sell", shopName: "Shop", onClose() {}, onChoose() {}, onSignOut() {} } });
const MENUS = {
  sidebar: () => ({ type: app.PosSideNav, props: { mode: "sidebar", current: "Home", onNavigate() {}, onSignOut() {} } }),
  rail: () => ({ type: app.PosSideNav, props: { mode: "rail", current: "Home", onNavigate() {}, onSignOut() {} } })
};
const accountOf = (view) => {
  const marked = (name) => nodes(view).filter((node) => node.props?.[name] !== undefined && typeof node.type === "string");
  return { block: marked("data-menu-account")[0], name: marked("data-menu-account-name")[0], role: marked("data-menu-account-role")[0], action: marked("data-menu-account-action")[0], notes: marked("data-menu-account-note") };
};

for (const [place, menu] of Object.entries(MENUS)) {
  test(`23 ${place}: shared, the account's name and the two grey lines, no Sign out`, async () => {
    await signedIn();
    await share();
    const { block, name, role, action, notes } = accountOf(render(menu()));
    assert.equal(textOf(name), "Ama Mensah");
    assert.deepEqual(notes.map(textOf), ["Shared phone", "Sign out is in Settings."]);
    assert.equal(role, undefined);
    assert.equal(action, undefined);
    assert.equal(nodes({ tree: block }).some((node) => node.type === "button"), false);
    assert.equal(block.props.title, place === "rail" ? "Ama Mensah · Shared phone · Sign out is in Settings." : undefined);
  });

  test(`${place}: Switch is a row on a shared phone only (wide_v2 A), with the word of the phone's Menu`, async () => {
    await signedIn();
    const switchRow = () => nodes(render(menu())).find((node) => node.type === "button" && node.props["data-side-switch"] !== undefined);
    assert.equal(switchRow(), undefined, "not shared");
    await share();
    const row = switchRow();
    assert.equal(place === "rail" ? row.props["aria-label"] : textOf(row).trim(), "Switch");
  });

  test(`23 ${place}: not shared, name, role and the Sign out row`, async () => {
    await signedIn();
    const { name, role, action, notes } = accountOf(render(menu()));
    assert.equal(textOf(name), "Ama Mensah");
    assert.equal(textOf(role), "Salesperson");
    assert.equal(action.props["data-menu-account-action"], "sign-out");
    assert.deepEqual(notes, []);
  });
}

// The phone header's Menu button (31 Dec 2026): the icon alone, named Menu; a shared phone keeps the short name beside
// it, and there the person's full name is the button's name.
const menuButton = () => nodes(render({ type: app.PosHeader, props: { shopName: "My shop", onMenu() {}, sync: { kind: "saved", count: 0 } } })).find((node) => node.props?.["data-account-button"] !== undefined);

test("the header's Menu button is the icon alone, named Menu, signed in or not", async () => {
  assert.equal(menuButton().props["aria-label"], "Menu");
  assert.equal(textOf(menuButton()), "");
  await signedIn();
  assert.equal(menuButton().props["aria-label"], "Menu");
  assert.equal(textOf(menuButton()), "", "no name beside the icon");
  assert.match(menuButton().props.className, /\bh-12\b.*\bmin-w-12\b/);
  await share([]);
  assert.equal(textOf(menuButton()), "", "the switch on with nobody on the list is not shared");
});

test("on a shared phone the header's Menu button keeps the short name beside the icon", async () => {
  await signedIn();
  await share();
  assert.equal(textOf(menuButton()), "Ama");
  assert.equal(menuButton().props["aria-label"], "Ama Mensah");
});

// The account sheet (layout_v2 point 4) is the phone's place for the same block.
const sheetOf = (view) => {
  const marked = (name) => nodes(view).filter((node) => node.props?.[name] !== undefined && typeof node.type === "string");
  return { person: marked("data-account-person")[0], role: marked("data-account-role")[0], rows: marked("data-account-row").map((node) => node.props["data-account-row"]), notes: marked("data-account-note") };
};

test("23 account sheet: shared, the account's name, the Switch row and the grey line, no Sign out", async () => {
  await signedIn();
  await share();
  const { person, rows, notes } = sheetOf(render(SHEET()));
  assert.equal(textOf(person), "Ama Mensah");
  assert.deepEqual(notes.map(textOf), ["Sign out is in Settings."]);
  assert.equal(rows.includes("sign-out"), false);
  assert.equal(rows.includes("switch"), true, "Switch is for a shared phone only");
});

test("23 account sheet: not shared, name, role, no Switch, and the Sign out row", async () => {
  await signedIn();
  const { person, role, rows, notes } = sheetOf(render(SHEET()));
  assert.equal(textOf(person), "Ama Mensah");
  assert.equal(textOf(role), "Salesperson");
  assert.equal(rows.includes("sign-out"), true);
  assert.equal(rows.includes("switch"), false);
  assert.deepEqual(notes, []);
});

test("23 account sheet: shared and signed out, the Sign in row as on any phone", async () => {
  await share();
  const { rows, notes } = sheetOf(render(SHEET()));
  assert.equal(rows.includes("sign-in"), true);
  assert.deepEqual(notes, []);
});

test("23: shared and signed out, the sidebar's Sign in row as on any phone", async () => {
  await share();
  const { action, notes } = accountOf(render(MENUS.sidebar()));
  assert.equal(action.props["data-menu-account-action"], "sign-in");
  assert.deepEqual(notes, []);
});

test("47: on a shared phone Settings still signs out, after the question with the extra line", async () => {
  await signedIn();
  await share();
  const view = render({ type: app.SettingsProfitTools, props: { shopName: "My shop", onNavigate() {}, onBack() {} } });
  const draw = async () => { for (let tries = 0; tries < 100 && !button(view, "Sign out"); tries += 1) { flushEffects(view, { tracked: true }); await new Promise((resolve) => setTimeout(resolve, 10)); view.rerender(); } };
  await draw();
  button(view, "Sign out").props.onClick();
  view.rerender();
  assert.ok(nodes(view).some((node) => node.props?.["data-sign-out-shared"] !== undefined && textOf(node) === OTHERS));
  nodes(view).find((node) => node.type === "button" && node.props["data-sign-out-confirm"] !== undefined).props.onClick();
  for (let tries = 0; tries < 100 && app.getAuthState().state !== "signedOut"; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(app.getAuthState().state, "signedOut");
});
