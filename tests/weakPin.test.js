import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.weak_pin (security audit S-6, 12 Dec 2026): when a person CHOOSES a PIN and the server
// answers 400 pin_too_weak, the screen shows “Choose a PIN that is harder to guess.” in the error style
// under the PIN boxes, in the alert region, the PIN boxes are marked, and editing the PIN lets the person
// try again. Screens: 75 Connect my shop, 77 Forgot your PIN (new PIN), 78 Choose your own PIN, 93 Connect
// my shop again. Never the generic refusal; the PIN is never logged.

const URL = "http://localhost:8080";
const PIN = "123456";
const BETTER = "482913";
const LINE = "Choose a PIN that is harder to guess.";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
let app;
let calls;
let logged;

function weakFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push(path);
    const weak = ["/v1/auth/register-shop", "/v1/auth/recover-owner-pin", "/v1/auth/change-pin"].includes(path);
    const [status, reply] = weak ? [400, { error: "pin_too_weak", message: `PIN ${PIN} is too weak` }] : [404, { error: "not_found" }];
    return { ok: false, status, text: async () => JSON.stringify(reply) };
  };
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  calls = [];
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(weakFetch());
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture("login").response.userId });
});

afterEach(() => {
  app.stopShopSync();
  for (const name of consoleMethods) console[name] = realConsole[name];
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|${BETTER}`), "a PIN is never logged");
});

async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

const inputs = (view) => [...walk(view.tree)].filter((node) => node.type === "input");
const pinInputs = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const phoneInput = (view) => inputs(view).find((node) => node.props.type === "tel");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const submitButton = (view) => [...walk(view.tree)].find((node) => node.type === "button" && node.props.type === "submit");
const alertRegion = (view) => [...walk(view.tree)].find((node) => node.props?.role === "alert");
async function submit(view) {
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(view);
}

// After the refusal: the line in the alert region (no generic refusal or support link), the first PIN box
// marked and pointing at it; then a new PIN in both boxes clears the line and the button works again.
async function assertWeakThenRetry(view, { errorId }) {
  await submit(view);
  const region = alertRegion(view);
  assert.ok(region, "an alert region");
  assert.equal(textOf(region), LINE);
  assert.equal(region.props.id, errorId);
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false, "not the generic refusal");
  const [first] = pinInputs(view);
  assert.equal(first.props["aria-invalid"], true, "the PIN boxes are marked");
  assert.match(String(first.props["aria-describedby"] ?? ""), new RegExp(errorId));
  assert.equal(first.props.value, PIN, "the PIN stays until the person edits it");
  type(view, pinInputs(view)[0], BETTER);
  type(view, pinInputs(view)[1], BETTER);
  assert.equal(alertRegion(view), undefined, "editing clears the line");
  assert.equal(submitButton(view).props.disabled, false, "the button works again");
}

test("75 Connect my shop: pin_too_weak shows the line under the PIN boxes", async () => {
  const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(view, phoneInput(view), "0244123456");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await assertWeakThenRetry(view, { errorId: "connect-error" });
  assert.ok(calls.includes("/v1/auth/register-shop"));
});

test("77 Forgot your PIN: pin_too_weak on the new PIN shows the line", async () => {
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  type(view, phoneInput(view), "0244123456");
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "characters"), "K7MQ4XPD9TWE");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await assertWeakThenRetry(view, { errorId: "forgot-pin-error" });
  assert.ok(calls.includes("/v1/auth/recover-owner-pin"));
  app.dropRecoveryCode();
});

test("78 Choose your own PIN: pin_too_weak shows the line", async () => {
  app.holdTemporaryPin("905172");
  const view = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {} } });
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await assertWeakThenRetry(view, { errorId: "choose-pin-error" });
  assert.ok(calls.includes("/v1/auth/change-pin"));
  app.dropTemporaryPin();
});

test("93 Connect my shop again: pin_too_weak shows the line, not the generic refusal", async () => {
  const shop = { id: app.currentShopId(), name: "Market", country: "GH" };
  const owner = { userId: fixture("login").response.userId, role: "owner", phone: "+233244123456", shopIds: [shop.id], name: "Ama" };
  await app.rememberOwner(shop, owner);
  await app.rememberShopAccounts([shop.id], owner);
  const view = render({ type: app.ReconnectShop, props: { owner: { shopName: "Market", country: "GH", ownerPhone: "+233244123456" }, onBack() {}, onReconnected() {} } });
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await assertWeakThenRetry(view, { errorId: "reconnect-error" });
  assert.ok(calls.includes("/v1/auth/register-shop"));
});
