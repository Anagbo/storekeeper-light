import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// A6 unlink: right after a sign-in is refused because this phone belongs to someone else (74 login,
// 77 recover, 78 change PIN), the app ends that session with POST /v1/auth/logout { refreshToken,
// unlinkDevice: true } (no bearer) in the background. The refusal screens never wait for it; a failed
// call is silent and tried again at most twice while the screen is open. The refresh token is in no log
// line, no database and no error. register-shop (75) is a sign-up with this phone's own user id: it is
// never refused, so it never unlinks.

const URL = "http://localhost:8080";
const PIN = "482913";
const NEW_PIN = "905172";
const OLD_CODE = "K7MQ-4XPD-9TWE";
const NEW_CODE = "N9CF-6VBD-XS3M";
const TOKEN = "Zr8RefusedSessionToken0nlyInMemory4u7Lq2Wd";
const KOFI = "8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41";
const SIGN_IN_REFUSED = "This phone is already used by another person in this shop. Use your own phone.";
const RECOVERED = "Your new PIN is set. This phone is already used by another person, so you’re not signed in here. Write down this code, then sign in on your own phone with your new PIN.";
const PIN_SAVED = "Your new PIN is saved. This phone is already used by another person, so you’re not signed in here. Sign in on your own phone with your new PIN.";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));

let app;
let calls;
let routes;
let logged;
let unhandled;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
const onUnhandled = (error) => unhandled.push(error);

function session(extra = {}) {
  return { ...fixture("login").response, refreshToken: TOKEN, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds: [app.currentShopId()], ...extra };
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.dropPendingUnlinks();
  app.setUnlinkRetryDelays([5, 5]);
  calls = [];
  routes = { "POST /v1/auth/logout": () => [204, undefined] };
  logged = [];
  unhandled = [];
  process.on("unhandledRejection", onUnhandled);
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push({ path, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const [status, reply] = await (routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }]);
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
  app.dropPendingUnlinks();
  app.setUnlinkRetryDelays(null);
  app.dropRecoveryCode();
  app.dropTemporaryPin();
  process.off("unhandledRejection", onUnhandled);
  for (const name of consoleMethods) console[name] = realConsole[name];
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${TOKEN}|${PIN}|${NEW_PIN}`), "no token or PIN in a log line");
  assert.deepEqual(unhandled, [], "nothing thrown in the background");
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(view, rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await wait(2);
  }
  view.rerender();
}

const inputs = (view) => [...walk(view.tree)].filter((node) => node.type === "input");
const pinInputs = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const phoneInput = (view) => inputs(view).find((node) => node.props.type === "tel");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const errorLine = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-error"] !== undefined);
async function submit(view) {
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(view);
}
const logoutCalls = () => calls.filter((call) => call.path === "/v1/auth/logout");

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

// The three refused flows, each run on its screen. Returns what the person sees.
const flows = {
  async "74 Sign in"() {
    routes["POST /v1/auth/login"] = () => [200, session()];
    const view = render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
    flushEffects(view, { tracked: true });
    type(view, phoneInput(view), "0244123456");
    type(view, pinInputs(view)[0], PIN);
    await submit(view);
    return { view, shown: textOf(errorLine(view)), expected: SIGN_IN_REFUSED };
  },
  async "77 Forgot your PIN"() {
    routes["POST /v1/auth/recover-owner-pin"] = () => [200, session({ recoveryCode: NEW_CODE })];
    const navigated = [];
    const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
    type(view, phoneInput(view), "0244123456");
    type(view, inputs(view).find((node) => node.props.autoCapitalize === "characters"), OLD_CODE);
    type(view, pinInputs(view)[0], NEW_PIN);
    type(view, pinInputs(view)[1], NEW_PIN);
    await submit(view);
    assert.equal(app.heldRecoveryCode(), NEW_CODE, "77 keeps its new code");
    const code = render({ type: app.RecoveryCode, props: { notSignedIn: true, onDone() {}, clipboard: { writeText: async () => {} } } });
    flushEffects(code, { tracked: true });
    return { view: code, shown: JSON.stringify([navigated, textOf(errorLine(code))]), expected: JSON.stringify([[["RecoveryCode", { notSignedIn: true, phone: "244123456" }]], RECOVERED]) };
  },
  async "78 Choose your own PIN"() {
    routes["POST /v1/auth/change-pin"] = () => [200, session()];
    app.holdTemporaryPin(PIN);
    const back = [];
    const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, onSignInAgain: (params) => back.push(params) } });
    flushEffects(choose, { tracked: true });
    type(choose, pinInputs(choose)[0], NEW_PIN);
    type(choose, pinInputs(choose)[1], NEW_PIN);
    await submit(choose);
    unmount(choose);
    const view = render({ type: app.SignIn, props: { params: back[0], onSignedIn() {}, onNavigate() {} } });
    flushEffects(view, { tracked: true });
    return { view, shown: JSON.stringify([back, textOf(errorLine(view))]), expected: JSON.stringify([[{ phone: "0244123456", failure: { kind: "pinSavedPhoneUsedByOther" } }], PIN_SAVED]) };
  }
};

for (const [name, run] of Object.entries(flows)) {
  test(`${name} refused: logout once with unlinkDevice and the reply's refresh token, no bearer`, async () => {
    const before = await everythingStored();
    const { view, shown, expected } = await run();
    await wait(30);
    assert.equal(shown, expected, "the refusal screen as before");
    assert.deepEqual(logoutCalls().map((call) => call.body), [{ refreshToken: TOKEN, unlinkDevice: true }]);
    assert.equal(logoutCalls()[0].headers.authorization, undefined, "no bearer");
    assert.equal(app.getAuthState().state, "signedOut");
    const stored = await everythingStored();
    assert.equal(stored, before, "nothing on the phone changed");
    assert.doesNotMatch(stored, new RegExp(TOKEN));
    unmount(view);
  });

  test(`${name} refused: the refusal does not wait for the unlink, which comes after it`, async () => {
    let release;
    const order = [];
    routes["POST /v1/auth/logout"] = () => { order.push("logout"); return new Promise((resolve) => { release = () => resolve([204, undefined]); }); };
    const { view, shown, expected } = await run();
    order.push("screen");
    assert.equal(shown, expected, "shown while the unlink is still out");
    assert.equal(logoutCalls().length, 1);
    const refusedAt = calls.findIndex((call) => call.path !== "/v1/auth/logout");
    assert.ok(calls.findIndex((call) => call.path === "/v1/auth/logout") > refusedAt, "after the sign-in reply");
    release();
    await wait(30);
    assert.equal(logoutCalls().length, 1, "no second call after it succeeds");
    unmount(view);
  });

  test(`${name} refused: a failing unlink is silent, tried at most twice more, and changes nothing`, async () => {
    const before = await everythingStored();
    routes["POST /v1/auth/logout"] = () => [503, { error: "unavailable" }];
    const { view, shown, expected } = await run();
    await wait(60);
    assert.equal(shown, expected);
    assert.equal(logoutCalls().length, 3, "the first try and two more");
    for (const call of logoutCalls()) assert.deepEqual(call.body, { refreshToken: TOKEN, unlinkDevice: true });
    assert.equal(await everythingStored(), before);
    assert.deepEqual(logged, [], "nothing said or logged");
    await wait(30);
    assert.equal(logoutCalls().length, 3, "then it gives up");
    unmount(view);
  });
}

test("offline: a fetch that throws is retried and dropped silently", async () => {
  routes["POST /v1/auth/logout"] = () => { throw new TypeError("Failed to fetch"); };
  const { view, shown, expected } = await flows["74 Sign in"]();
  await wait(60);
  assert.equal(shown, expected);
  assert.equal(logoutCalls().length, 3);
  unmount(view);
});

test("closing the refusal screen stops the retries (74 and 76)", async () => {
  routes["POST /v1/auth/logout"] = () => [503, undefined];
  app.setUnlinkRetryDelays([400, 400]);
  const first = await flows["74 Sign in"]();
  assert.equal(logoutCalls().length, 1);
  unmount(first.view);
  await wait(900);
  assert.equal(logoutCalls().length, 1, "no try after 74 closed");

  calls = [];
  const second = await flows["77 Forgot your PIN"]();
  assert.equal(logoutCalls().length, 1);
  unmount(second.view);
  await wait(900);
  assert.equal(logoutCalls().length, 1, "no try after 76 closed");
});

test("the refresh token is in no error: not its JSON, its message, its keys or its body", async () => {
  routes["POST /v1/auth/login"] = () => [200, session()];
  routes["POST /v1/auth/recover-owner-pin"] = () => [200, session({ recoveryCode: NEW_CODE })];
  for (const call of [
    () => app.login({ phone: "0244123456", pin: PIN }),
    () => app.recoverOwnerPin({ phone: "0244123456", recoveryCode: OLD_CODE, newPin: NEW_PIN })
  ]) {
    const error = await call().then(() => null, (caught) => caught);
    assert.equal(error?.code, "phone_used_by_other");
    const seen = [JSON.stringify(error), String(error), error.stack, JSON.stringify(error.body), JSON.stringify(Object.keys(error))].join("\n");
    assert.doesNotMatch(seen, new RegExp(TOKEN));
  }
  await wait(30);
  assert.equal(logoutCalls().length, 2);
});

test("an allowed sign-in (74, 77, 78) and a shop registration (75) never call logout", async () => {
  await app.setShopIdentity({ shopId: app.currentShopId(), localOwnerActorId: fixture("login").response.userId });
  routes["POST /v1/auth/login"] = () => [200, session()];
  await app.login({ phone: "0244123456", pin: PIN });
  routes["POST /v1/auth/recover-owner-pin"] = () => [200, session({ recoveryCode: NEW_CODE })];
  await app.recoverOwnerPin({ phone: "0244123456", recoveryCode: OLD_CODE, newPin: NEW_PIN });
  app.holdTemporaryPin(PIN);
  routes["POST /v1/auth/change-pin"] = () => [200, session()];
  const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, onSignInAgain() { throw new Error("not expected"); } } });
  flushEffects(choose, { tracked: true });
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);
  assert.equal(app.getAuthState().state, "signedIn");
  unmount(choose);

  const register = fixture("register-shop");
  routes["POST /v1/auth/register-shop"] = () => [201, { ...register.response, refreshToken: TOKEN, shopIds: [app.currentShopId()] }];
  await app.registerShop({ name: "Ama Mensah", userId: register.response.userId, shopId: app.currentShopId(), shopName: "Ama's Provisions", phone: "0244123456", pin: PIN });
  await wait(30);
  assert.equal(app.getAuthState().state, "signedIn");
  assert.deepEqual(logoutCalls(), []);
});
