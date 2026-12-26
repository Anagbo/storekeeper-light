import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// A6: a sign-in refused because this phone belongs to someone else in a shop on it (src/db/shopOpener.js),
// after the server has already changed something. No pre-check is possible (the user id and shops come
// with the reply), so: 77 shows the new recovery code on 76 and does not sign in; 78 drops the spent
// temporary PIN and goes to Sign in with the line; 74 keeps its line.

const URL = "http://localhost:8080";
const PIN = "482913";
const NEW_PIN = "905172";
const OLD_CODE = "K7MQ-4XPD-9TWE";
const NEW_CODE = "N9CF-6VBD-XS3M";
const KOFI = "8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const RECOVERED = "Your new PIN is set. This phone is already used by another person, so you’re not signed in here. Write down this code, then sign in on your own phone with your new PIN.";

let app;
let calls;
let routes;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));

function session(extra = {}) {
  return { ...fixture("login").response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds: [app.currentShopId()], ...extra };
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  calls = [];
  routes = { "POST /v1/auth/logout": () => [204, undefined] };
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  // This phone belongs to Kofi; the replies are Ama's (the fixture's user).
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: KOFI });
  await app.recordCashSale({ amountPesewas: 1200 });
});

afterEach(() => {
  app.stopShopSync();
  app.dropRecoveryCode();
  app.dropTemporaryPin();
  for (const name of consoleMethods) console[name] = realConsole[name];
  // Never a PIN or a recovery code in a log line.
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|${NEW_PIN}|K7MQ|N9CF`), line);
});

async function settle(view, rounds = 8) {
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
const errorLine = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-error"] !== undefined);
const button = (view, label) => [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === label);
async function submit(view) {
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(view);
}

// Everything stored on the phone (every database, every table), for "nothing changes" and "no PIN or code".
async function everythingStored() {
  const dump = {};
  for (const name of await Dexie.getDatabaseNames()) {
    const database = new Dexie(name);
    await database.open();
    for (const table of database.tables) dump[`${name}/${table.name}`] = await table.toArray();
    database.close();
  }
  return JSON.stringify(dump);
}

function unmount(view) {
  for (const instance of view.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();
}

test("77 refused: the new recovery code is held for 76, nobody is signed in, nothing on the phone changes", async () => {
  routes["POST /v1/auth/recover-owner-pin"] = () => [200, session({ recoveryCode: NEW_CODE })];
  const before = await everythingStored();
  const navigated = [];
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
  type(view, phoneInput(view), "0244123456");
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "characters"), OLD_CODE);
  type(view, pinInputs(view)[0], NEW_PIN);
  type(view, pinInputs(view)[1], NEW_PIN);
  await submit(view);

  assert.equal(calls.filter((call) => call.path === "/v1/auth/recover-owner-pin").length, 1);
  assert.deepEqual(navigated, [["RecoveryCode", { notSignedIn: true, phone: "244123456" }]], "a flag and the phone, never the code");
  assert.equal(app.heldRecoveryCode(), NEW_CODE, "the new code is not lost");
  assert.equal(errorLine(view), undefined);
  assert.deepEqual(pinInputs(view).map((input) => input.props.value), ["", ""], "the PINs are cleared");
  assert.equal(app.getAuthState().state, "signedOut");
  assert.deepEqual(calls.filter((call) => call.path === "/v1/auth/logout").map((call) => call.body.refreshToken), [session().refreshToken], "the new session is ended");
  assert.equal(await everythingStored(), before, "nothing on the phone changed (sales, outbox, sign-in, accounts)");
  assert.doesNotMatch(before, /N9CF|K7MQ/);
});

test("76 not signed in: the line, the code once; Done after the tick leads on; the code goes with the screen", async () => {
  app.resetBrowserBack();
  app.holdRecoveryCode(NEW_CODE);
  let done = 0;
  const view = render({ type: app.RecoveryCode, props: { notSignedIn: true, onDone: () => { done += 1; }, clipboard: { writeText: async () => {} } } });
  flushEffects(view, { tracked: true });
  assert.equal(textOf(errorLine(view)), RECOVERED);
  assert.equal(textOf([...walk(view.tree)].find((node) => node.props?.["data-recovery-code"] !== undefined)), NEW_CODE);
  assert.equal(button(view, "Done").props.disabled, true);
  [...walk(view.tree)].find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  view.rerender();
  button(view, "Done").props.onClick();
  assert.equal(done, 1);
  assert.equal(app.heldRecoveryCode(), "");

  // Closed any other way (a remount, the app leaving): the code goes too.
  app.holdRecoveryCode(NEW_CODE);
  const again = render({ type: app.RecoveryCode, props: { notSignedIn: true, onDone() {} } });
  flushEffects(again, { tracked: true });
  assert.equal(app.heldRecoveryCode(), NEW_CODE, "held while the screen is up");
  unmount(again);
  assert.equal(app.heldRecoveryCode(), "");
});

test("76 signed in (the usual case): no line, and the code is not dropped by the screen", () => {
  app.resetBrowserBack();
  app.holdRecoveryCode(NEW_CODE);
  const view = render({ type: app.RecoveryCode, props: { onDone() {} } });
  flushEffects(view, { tracked: true });
  assert.equal(errorLine(view), undefined);
  unmount(view);
  assert.equal(app.heldRecoveryCode(), NEW_CODE);
});

test("76 not signed in: Done goes to the Sign in behind 77, or to a new Sign in over what was there", () => {
  const params = { phone: "244123456" };
  const flow = app.pushRoute(app.pushRoute(app.pushRoute(app.createRouteState("Home"), "SignIn", { phone: "1" }), "ForgotPin", {}), "RecoveryCode", { notSignedIn: true });
  const back = app.backToSignInState(flow, params);
  assert.deepEqual([back.current, back.params, back.history.map((entry) => entry.current)], ["SignIn", params, ["Home"]]);
  const lone = app.backToSignInState(app.pushRoute(app.createRouteState("ForgotPin"), "RecoveryCode", {}), params);
  assert.deepEqual([lone.current, lone.params, lone.history.map((entry) => entry.current)], ["SignIn", params, ["Sell"]], "layout_v2 point 12: the start (Sell) is under it, not Home");
});

const PIN_SAVED = "Your new PIN is saved. This phone is already used by another person, so you’re not signed in here. Sign in on your own phone with your new PIN.";

test("78 refused: the temporary PIN is dropped, Sign in shows the line once, nothing on the phone changes", async () => {
  routes["POST /v1/auth/change-pin"] = () => [200, session()];
  const before = await everythingStored();
  app.holdTemporaryPin(PIN);
  const back = [];
  let signedIn = 0;
  const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn: () => { signedIn += 1; }, onSignInAgain: (params) => back.push(params) } });
  flushEffects(choose, { tracked: true });
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);

  assert.equal(calls.filter((call) => call.path === "/v1/auth/change-pin").length, 1, "asked once; no second try with the spent PIN");
  assert.deepEqual(back, [{ phone: "0244123456", failure: { kind: "pinSavedPhoneUsedByOther" } }], "no PIN in the params");
  assert.equal(app.heldTemporaryPin(), "", "the temporary PIN is gone from memory");
  assert.equal(signedIn, 0);
  assert.equal(app.getAuthState().state, "signedOut");
  assert.equal(await everythingStored(), before, "nothing on the phone changed");
  assert.doesNotMatch(before, new RegExp(`${PIN}|${NEW_PIN}`));

  const view = render({ type: app.SignIn, props: { params: back[0], onSignedIn() {}, onNavigate() {} } });
  assert.equal(textOf(errorLine(view)), PIN_SAVED);
  assert.notEqual(pinInputs(view)[0].props["aria-invalid"], true, "not the wrong-PIN look");
  type(view, pinInputs(view)[0], "9");
  assert.equal(errorLine(view), undefined, "gone once the person types");
});

// Contract 78, THE NEW CODE IS NEVER LOST UNSEEN (b), 26 Dec 2026: an owner's reply carries a new code.
test("78 refused for an owner with a new code: 76 first with the line of 77, then Sign in without a line", async () => {
  app.resetBrowserBack();
  routes["POST /v1/auth/change-pin"] = () => [200, session({ role: "owner", needsRecoveryCode: false, recoveryCode: NEW_CODE })];
  const before = await everythingStored();
  app.holdTemporaryPin(PIN);
  let flow = app.pushRoute(app.pushRoute(app.createRouteState("Home"), "SignIn", { phone: "1", notice: "temporaryPin" }), "ChoosePin", { phone: "0244123456" });
  const choose = render({ type: app.ChoosePin, props: { params: flow.params, onSignedIn: () => assert.fail("not signed in"), onSignInAgain: () => assert.fail("76 comes first"), onNavigate: (route, params) => { flow = app.pushRoute(flow, route, params); } } });
  flushEffects(choose, { tracked: true });
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);

  assert.deepEqual([flow.current, flow.params], ["RecoveryCode", { notSignedIn: true, phone: "0244123456" }], "a flag and the phone, never the code");
  assert.equal(app.heldRecoveryCode(), NEW_CODE);
  assert.equal(app.heldTemporaryPin(), "", "the temporary PIN is spent");
  assert.deepEqual(pinInputs(choose).map((input) => input.props.value), ["", ""]);
  assert.equal(app.getAuthState().state, "signedOut");
  assert.equal(await everythingStored(), before, "nothing on the phone changed, so no code either");
  assert.doesNotMatch(before, /N9CF/);

  const code = render({ type: app.RecoveryCode, props: { notSignedIn: true, onDone: () => { flow = app.backToSignInState(flow, app.recoveryDoneParams(flow.params)); }, clipboard: { writeText: async () => {} } } });
  flushEffects(code, { tracked: true });
  assert.equal(textOf(errorLine(code)), RECOVERED);
  assert.equal(textOf([...walk(code.tree)].find((node) => node.props?.["data-recovery-code"] !== undefined)), NEW_CODE);
  [...walk(code.tree)].find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  code.rerender();
  button(code, "Done").props.onClick();
  assert.equal(app.heldRecoveryCode(), "", "dropped on Done");
  assert.deepEqual([flow.current, flow.params, flow.history.map((entry) => entry.current)], ["SignIn", { phone: "0244123456", failure: null, notice: null }, ["Home"]], "no older line comes back");
});

test("78 normal case still signs in", async () => {
  await app.setShopIdentity({ shopId: app.currentShopId(), localOwnerActorId: fixture("login").response.userId });
  routes["POST /v1/auth/change-pin"] = () => [200, session()];
  app.holdTemporaryPin(PIN);
  const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, onSignInAgain() { throw new Error("not expected"); } } });
  flushEffects(choose, { tracked: true });
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);
  assert.equal(app.getAuthState().state, "signedIn");
  assert.equal(app.heldTemporaryPin(), "");
});

test("74 refused: the same line as before, the form kept, nothing on the phone changes", async () => {
  routes["POST /v1/auth/login"] = () => [200, session()];
  const before = await everythingStored();
  const view = render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
  type(view, phoneInput(view), "0244123456");
  type(view, pinInputs(view)[0], PIN);
  await submit(view);
  assert.equal(textOf(errorLine(view)), "This phone is already used by another person. Use your own phone.");
  assert.equal(pinInputs(view)[0].props.value, PIN);
  assert.equal(app.getAuthState().state, "signedOut");
  assert.equal(await everythingStored(), before);
});
