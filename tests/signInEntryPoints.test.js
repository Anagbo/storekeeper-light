import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { weightRole } from "./helpers/weights.js";

// Sign-in item 4: the entry points. Settings 47 (Connect my shop / Signed in as {name} with Sign out
// and New recovery code / Sign in), the Home 22 notice (after the first sale, at most once a week until
// connected), and 21 "Already have an account? Sign in".

const URL = "http://localhost:8080";
const DAY = 86_400_000;
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
let app;
let routes;
let calls;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  routes = {};
  calls = [];
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push(path);
    const route = routes[`${init.method} ${path}`];
    const [status, reply] = route ? route() : [503, undefined];
    return { ok: status >= 200 && status < 300, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl(URL);
  await app.startShops();
});

async function settle(view, rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

const buttonNamed = (view, label) => [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === label);

// Connect my shop through 75 itself, so the session is the one the screens use.
async function connectOwner(name) {
  const shopId = app.currentShopId();
  routes["POST /v1/auth/register-shop"] = () => [201, { ...fixture("register-shop").response, accessExpiresAt: Date.now() + 900_000, shopIds: [shopId] }];
  const connect = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  const inputs = () => [...walk(connect.tree)].filter((node) => node.type === "input");
  const type = (input, value) => { input.props.onChange({ target: { value } }); connect.rerender(); };
  type(inputs().find((node) => node.props.autoCapitalize === "words"), name);
  type(inputs().find((node) => node.props.type === "tel"), "0244123456");
  type(inputs().filter((node) => node.props.inputMode === "numeric")[0], "482913");
  type(inputs().filter((node) => node.props.inputMode === "numeric")[1], "482913");
  await [...walk(connect.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(connect, 4);
  app.dropRecoveryCode();
  app.stopShopSync();
  return shopId;
}

function settings(navigated) {
  return render({ type: app.SettingsProfitTools, props: { shopName: "My shop", savedShopName: "", onShopNameChange() {}, onBack() {}, onNavigate: (route) => navigated.push(route) } });
}

test("47: not connected, the Shop group has Connect my shop (75) and Sign in (74)", async () => {
  const navigated = [];
  const view = settings(navigated);
  await settle(view);
  buttonNamed(view, "Connect my shop").props.onClick();
  buttonNamed(view, "Sign in").props.onClick();
  assert.deepEqual(navigated, ["ConnectShop", "SignIn"]);
  assert.doesNotMatch(textOf(view.tree), /Signed in as/);
  // Type weights: these two rows are actions (button weight); rows that name a screen keep the name weight.
  const title = (id) => [...walk(view.tree)].find((node) => node.props?.id === `${id}-title`);
  assert.equal(weightRole(title("settings-connect")), "button", "Connect my shop: the button weight");
  assert.equal(weightRole(title("settings-sign-in")), "button", "Sign in: the button weight");
  for (const id of ["settings-momo", "settings-backup"]) {
    const row = title(id);
    if (row) assert.equal(weightRole(row), "name", `${id}: the name weight`);
  }
});

// Sign out asks first (wiring 47): the row opens the dialog, whose own Sign out button signs out.
async function confirmSignOut(view) {
  buttonNamed(view, "Sign out").props.onClick();
  view.rerender();
  await [...walk(view.tree)].find((node) => node.props?.["data-sign-out-confirm"] !== undefined && typeof node.type === "string").props.onClick();
  for (let tries = 0; tries < 50 && app.getAuthState().state !== "signedOut"; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

test("47: connected, Signed in as {name} with Sign out and New recovery code; Sign out keeps the shop and shows Sign in", async () => {
  const shopId = await connectOwner("Ama Mensah");
  const navigated = [];
  const view = settings(navigated);
  await settle(view);
  assert.match(textOf(view.tree), /Signed in as Ama Mensah/);
  assert.equal(buttonNamed(view, "Connect my shop"), undefined, "no Connect row once connected");
  buttonNamed(view, "New recovery code").props.onClick();
  view.rerender();
  assert.ok([...walk(view.tree)].some((node) => node.props?.["data-new-code-ask"] !== undefined), "asks for the PIN first");
  routes["POST /v1/auth/logout"] = () => [204, undefined];
  await confirmSignOut(view);
  await settle(view);
  assert.ok(calls.includes("/v1/auth/logout"));
  assert.equal(app.getAuthState().state, "signedOut");
  assert.equal(app.currentShopId(), shopId, "the shop stays open on this phone");
  assert.doesNotMatch(textOf(view.tree), /Signed in as/);
  assert.equal(buttonNamed(view, "Connect my shop"), undefined, "still connected: Sign in, not Connect");
  buttonNamed(view, "Sign in").props.onClick();
  assert.deepEqual(navigated, ["SignIn"]);
  assert.equal(await app.isShopConnected(shopId), true, "the notice does not come back after a sign-out");
});

test("47: Sign out offline still signs this phone out", async () => {
  await connectOwner("Ama");
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  const view = settings([]);
  await settle(view);
  await confirmSignOut(view);
  await settle(view);
  assert.equal(app.getAuthState().state, "signedOut");
});

test("22 notice: only after the first sale, at most once a week, never once connected", async () => {
  const shopId = app.currentShopId();
  const now = new Date(2026, 10, 30, 10, 0).getTime();
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: false, connected: false, now }), false, "no sale yet");
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: false, now }), true, "after the first sale");
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: false, now: now + 3_600_000 }), true, "stays for the day");
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: false, now: now + DAY }), false, "not the next day");
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: false, now: now + 6 * DAY }), false);
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: false, now: now + 7 * DAY }), true, "a week later");
  assert.equal(await app.connectNoticeDue({ shopId, hasSale: true, connected: true, now: now + 7 * DAY }), false, "hidden once connected");
});

test("22 notice: the wording, amber not red, and the outlined Connect my shop opens 75", async () => {
  const navigated = [];
  const view = render({ type: app.ConnectNotice, props: { onNavigate: (route) => navigated.push(route) } });
  assert.match(textOf(view.tree), /Your shop is only on this phone\.Connect it to keep a safe copy and use it on more phones\./);
  const section = [...walk(view.tree)].find((node) => node.type === "section");
  assert.doesNotMatch(section.props.className, /rose|red/);
  const button = buttonNamed(view, "Connect my shop");
  assert.match(button.props.className, /min-h-12/);
  button.props.onClick();
  assert.deepEqual(navigated, ["ConnectShop"]);
});

test("21: Already have an account? Sign in is an outlined button under Continue that opens 74", async () => {
  const navigated = [];
  const view = render({ type: app.HowDoYouWantToSell, props: { onNavigate: (route) => navigated.push(route), onCompleteSetup() {} } });
  await settle(view, 3);
  // "Sign in" is held together by a non-breaking space.
  const words = "Already have an account? Sign in";
  const link = buttonNamed(view, words);
  // B1 (5 Dec 2026): the quiet text link became an outlined button (52px).
  assert.match(link.props.className, /min-h-\[52px\]/);
  const order = [...walk(view.tree)].filter((node) => node.type === "button").map(textOf);
  assert.ok(order.indexOf("Continue") < order.indexOf(words));
  link.props.onClick();
  assert.deepEqual(navigated, ["SignIn"]);
});
