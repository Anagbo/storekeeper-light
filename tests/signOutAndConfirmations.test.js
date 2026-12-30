import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 47, 22 and 23 (7 Dec 2026): Sign out asks first, the app-level "Signed in as" and "Signed out."
// lines, and the Menu account block. The real browser part is signOutAndConfirmationsEdge.test.js.

const URL = "http://localhost:8080";
const PIN = "482913";
const fixture = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));

let app;
let routes;
let calls;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

const session = (extra = {}) => ({ ...fixture.response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds: [app.currentShopId()], ...extra });
const setOnline = (onLine) => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine } });

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signedInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.takeNotice();
  routes = { "POST /v1/auth/logout": () => [204, undefined] };
  calls = [];
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push(path);
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [503, undefined];
    return { ok: status >= 200 && status < 300, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture.response.userId });
});

afterEach(() => {
  mock.timers.reset();
  app.stopShopSync();
  for (const name of consoleMethods) console[name] = realConsole[name];
  Object.defineProperty(globalThis, "navigator", realNavigator);
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|Signed in|Signed out|Ama Mensah`, "i"), line);
});

async function signedIn(extra = {}) {
  routes["POST /v1/auth/login"] = () => [200, session({ name: "ama mensah", ...extra })];
  await app.login({ phone: "0244123456", pin: PIN });
}

const button = (view, name) => [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === name);
const until = async (check) => { for (let tries = 0; tries < 100 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10)); };

function line(props = {}) {
  const view = render({ type: app.SignedInLine, props });
  const draw = () => { view.rerender(); flushEffects(view, { tracked: true }); view.rerender(); };
  draw();
  const region = () => [...walk(view.tree)].find((node) => node.props?.["data-signed-in-line"] !== undefined);
  return { draw, text: () => (region() ? textOf(region()) : null) };
}

test("22: the signed-in line waits on a sign-in screen and shows on the screen landed on", async () => {
  routes["POST /v1/auth/login"] = () => [200, session({ name: "ama mensah" })];
  const view = render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
  const inputs = () => [...walk(view.tree)].filter((node) => node.type === "input");
  inputs().find((node) => node.props.type === "tel").props.onChange({ target: { value: "024 412 3456" } });
  view.rerender();
  inputs().find((node) => node.props.inputMode === "numeric").props.onChange({ target: { value: PIN } });
  view.rerender();
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(line({ onSignInScreen: true }).text(), null);
  assert.equal(line({ ready: false }).text(), null);
  assert.equal(line().text(), "Signed in as Ama Mensah.");
  assert.equal(line().text(), null, "once only");
});

for (const onSignInScreen of [false, true]) {
  test(`22: after a sign-out the line says “Signed out.” for three seconds${onSignInScreen ? ", on a sign-in screen too" : ""}`, async () => {
    await signedIn();
    await app.logout();
    mock.timers.enable({ apis: ["setTimeout"] });
    const shown = line({ onSignInScreen });
    assert.equal(shown.text(), "Signed out.");
    mock.timers.tick(app.SIGNED_IN_MS);
    shown.draw();
    assert.equal(shown.text(), null);
    assert.equal(line().text(), null, "once only");
  });
}

test("22: a sign-out offline says it too; a session that ends by itself says nothing", async () => {
  await signedIn();
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  await app.logout().catch(() => {});
  assert.equal(line().text(), "Signed out.");
  app.setAuthFetch(async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "invalid_refresh" }) }));
  await app.refresh().catch(() => {});
  assert.equal(line().text(), null);
});

test("22: neither line is after a restart, a renewal or a shop switch, and nothing is stored", async () => {
  await signedIn();
  app.resetAuthMemory();
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, session()];
  await app.refresh();
  const other = await app.createShop("Second shop");
  await app.switchShop(other.id);
  assert.equal(line().text(), null);
  await app.logout();
  line();
  let stored = "";
  for (const name of await Dexie.getDatabaseNames()) {
    const database = await new Dexie(name).open();
    for (const table of database.tables) stored += JSON.stringify(await table.toArray());
    database.close();
  }
  assert.doesNotMatch(stored, /justSigned|signedInLine|Signed in|Signed out/i);
});

function dialog() {
  const seen = { stayed: 0, signedOut: 0 };
  const view = render({ type: app.SignOutDialog, props: { onStay: () => { seen.stayed += 1; }, onSignedOut: () => { seen.signedOut += 1; } } });
  return { view, seen };
}

for (const role of ["owner", "salesperson"]) {
  test(`47: the question names the ${role} and offers Sign out and Stay signed in`, async () => {
    await signedIn({ role });
    setOnline(true);
    const { view } = dialog();
    const text = textOf(view.tree);
    assert.match(text, /Sign out Ama Mensah\?/);
    assert.match(text, /Unsent records stay on this phone\./);
    assert.doesNotMatch(text, /You are offline/);
    assert.equal(button(view, "Stay signed in").props.autoFocus, true);
    assert.ok(button(view, "Sign out"));
    assert.ok([...walk(view.tree)].some((node) => node.props?.role === "alertdialog"));
  });
}

test("47: offline adds the line about needing internet; with no name the title is “Sign out?”", async () => {
  await signedIn({ name: "" });
  setOnline(false);
  const { view } = dialog();
  assert.match(textOf(view.tree), /Sign out\?.*You are offline\. Signing in again needs internet\./);
});

test("47: Stay signed in changes nothing", async () => {
  await signedIn();
  const before = await app.appDb.meta.toArray();
  const { view, seen } = dialog();
  button(view, "Stay signed in").props.onClick();
  assert.deepEqual(seen, { stayed: 1, signedOut: 0 });
  assert.equal(app.getAuthState().state, "signedIn");
  assert.deepEqual(await app.appDb.meta.toArray(), before);
  assert.ok(!calls.includes("/v1/auth/logout"));
});

// The three places of the Menu block; `seen` collects what its row does.
const MENUS = {
  drawer: (seen) => ({ type: app.AccountSheet, props: { current: "Sell", shopName: "Shop", onClose() {}, onChoose: (route) => seen.push(route), onSignOut: () => seen.push("ask") } }),
  sidebar: (seen) => ({ type: app.PosSideNav, props: { mode: "sidebar", current: "Home", onNavigate: (route) => seen.push(route), onSignOut: () => seen.push("ask") } }),
  rail: (seen) => ({ type: app.PosSideNav, props: { mode: "rail", current: "Home", onNavigate: (route) => seen.push(route), onSignOut: () => seen.push("ask") } })
};
const accountOf = (view) => {
  const nodes = [...walk(view.tree)];
  const marked = (name) => nodes.find((node) => node.props?.[name] !== undefined && typeof node.type === "string");
  // The account sheet (layout_v2 point 4) marks its person, role and the Sign out or Sign in row its own way.
  const row = nodes.find((node) => node.type === "button" && ["sign-out", "sign-in"].includes(node.props?.["data-account-row"]));
  return { name: marked("data-menu-account-name") ?? marked("data-account-person"), role: marked("data-menu-account-role") ?? marked("data-account-role"), action: marked("data-menu-account-action") ?? row };
};

for (const [place, menu] of Object.entries(MENUS)) {
  for (const [role, word] of [["owner", "Owner"], ["salesperson", "Salesperson"], ["viewer", "Owner (view only)"]]) {
    test(`23 ${place}: the ${role}'s name, role and Sign out, which only asks`, async () => {
      await signedIn({ role });
      const seen = [];
      const { name, role: shownRole, action } = accountOf(render(menu(seen)));
      assert.equal(textOf(name), "Ama Mensah");
      assert.equal(textOf(shownRole), word);
      assert.equal(place === "rail" ? action.props["aria-label"] : textOf(action), "Sign out");
      action.props.onClick();
      assert.deepEqual(seen, ["ask"]);
      assert.equal(app.getAuthState().state, "signedIn");
    });
  }

  test(`23 ${place}: nobody signed in, a Sign in row that opens 74`, () => {
    const seen = [];
    const { name, role, action } = accountOf(render(menu(seen)));
    assert.equal(name, undefined);
    assert.equal(role, undefined);
    assert.equal(place === "rail" ? action.props["aria-label"] : textOf(action), "Sign in");
    action.props.onClick();
    assert.deepEqual(seen, ["SignIn"]);
  });
}

test("23: no account block in the side menu on setup and the sign-in screens", () => {
  const view = render({ type: app.PosSideNav, props: { bare: true, onNavigate() {} } });
  assert.equal(accountOf(view).action, undefined);
});

test("47: Sign out signs out, tells the server and keeps the records not sent yet", async () => {
  await signedIn();
  await app.recordCashSale({ amountPesewas: 1200 });
  const unsent = await app.currentShopDatabase().outbox.count();
  assert.ok(unsent > 0);
  const { view, seen } = dialog();
  button(view, "Sign out").props.onClick();
  await until(() => seen.signedOut);
  assert.equal(app.getAuthState().state, "signedOut");
  assert.ok(calls.includes("/v1/auth/logout"));
  assert.equal(await app.currentShopDatabase().outbox.count(), unsent);
});
