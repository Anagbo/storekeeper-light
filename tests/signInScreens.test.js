import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createFakeServer } from "./helpers/fakeServer.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Sign-in item 2: screens 74 (Sign in), 77 (Forgot your PIN) and 78 (Choose your own PIN) against a
// stub server that answers with the contract's shapes (tests/fixtures/contract/auth/).

const URL = "http://localhost:8080";
const PIN = "482913";
const NEW_PIN = "905172";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));

let app;
let calls;
let routes;
let server;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));

function session(shopIds, extra = {}) {
  return { ...fixture("login").response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds, ...extra };
}

function stubFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, body });
    const route = routes[`${init.method} ${path}`];
    let status = 404;
    let reply = { error: "not_found" };
    if (route) [status, reply] = await route(body, url);
    else if (path === "/v1/sync/push") [status, reply] = [200, await server.send(body)];
    else if (path === "/v1/sync/pull") {
      const query = Object.fromEntries(new globalThis.URL(url).searchParams);
      [status, reply] = [200, await server.fetchPage({ shopId: query.shopId, since: Number(query.since), limit: Number(query.limit) })];
    }
    return { ok: status >= 200 && status < 300, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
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
  routes = {};
  server = createFakeServer();
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(stubFetch());
  await app.setApiUrl(URL);
  await app.startShops();
});

afterEach(() => {
  app.stopShopSync();
  for (const name of consoleMethods) console[name] = realConsole[name];
  // Never a PIN or a recovery code in a log line.
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|${NEW_PIN}|K7MQ`), line);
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
const submitButton = (view, label) => [...walk(view.tree)].find((node) => node.type === "button" && node.props.type === "submit" && textOf(node) === label);
async function submit(view) {
  [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(view);
}
const errorLine = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-error"] !== undefined);
const notice = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-notice"] !== undefined);

function signIn(props = {}) {
  const done = { signedIn: 0, navigated: [] };
  const view = render({ type: app.SignIn, props: { onSignedIn: () => { done.signedIn += 1; }, onNavigate: (route, params) => done.navigated.push([route, params]), ...props } });
  return { view, done };
}

async function fillSignIn(view, phone = "024 412 3456", pin = PIN) {
  type(view, phoneInput(view), phone);
  type(view, pinInputs(view)[0], pin);
}

test("74: Sign in stays off until the phone is valid and six digits are typed", async () => {
  const { view } = signIn();
  assert.equal(submitButton(view, "Sign in").props.disabled, true);
  type(view, phoneInput(view), "024 412 3456");
  assert.equal(submitButton(view, "Sign in").props.disabled, true);
  type(view, pinInputs(view)[0], "48291");
  assert.equal(submitButton(view, "Sign in").props.disabled, true);
  type(view, pinInputs(view)[0], PIN);
  assert.equal(submitButton(view, "Sign in").props.disabled, false);
  assert.match(textOf(view.tree), /No internet\? Selling still works\. Sign in when you are online\./);
});

test("74: signing in to the open shop sends the international number, then pushes and pulls", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/login"] = () => [200, session([shopId])];
  const { view, done } = signIn();
  await fillSignIn(view);
  await submit(view);
  const login = calls.find((call) => call.path === "/v1/auth/login");
  assert.deepEqual(Object.keys(login.body).sort(), ["deviceId", "deviceName", "phone", "pin"]);
  assert.equal(login.body.phone, "+233244123456");
  assert.equal(done.signedIn, 1, "the flow is left (back to where it was opened)");
  assert.equal(app.getAuthState().state, "signedIn");
  const after = calls.slice(calls.indexOf(login) + 1).map((call) => call.path);
  assert.ok(after.includes("/v1/sync/pull"), `pulled after sign-in: ${after.join(", ")}`);
  const pushAt = after.indexOf("/v1/sync/push");
  if (pushAt >= 0) assert.ok(pushAt < after.indexOf("/v1/sync/pull"), "push before pull");
});

for (const [name, why] of [["wrong PIN", "wrong"], ["unknown number", "unknown"], ["locked user", "locked"]]) {
  test(`74: ${name} shows the one red line, the PIN boxes red, and the form kept (${why})`, async () => {
    routes["POST /v1/auth/login"] = () => [401, { error: "invalid_credentials" }];
    const { view, done } = signIn();
    await fillSignIn(view);
    await submit(view);
    assert.equal(textOf(errorLine(view)), "Check the number and PIN, or try again in 15 minutes.");
    assert.equal(pinInputs(view)[0].props["aria-invalid"], true);
    assert.equal(pinInputs(view)[0].props.value, PIN, "the form is kept");
    assert.equal(done.signedIn, 0);
    assert.equal(app.getAuthState().state, "signedOut");
    // Fixed (a digit changed): the line goes at once.
    type(view, pinInputs(view)[0], "48291");
    assert.equal(errorLine(view), undefined);
  });
}

test("74: any other failure is the neutral line, never red", async () => {
  for (const reply of [[429, { error: "too_many_attempts" }], [503, undefined]]) {
    routes["POST /v1/auth/login"] = () => reply;
    const { view } = signIn();
    await fillSignIn(view);
    await submit(view);
    assert.equal(errorLine(view), undefined);
    assert.equal(textOf(notice(view)), "Could not reach the server. Try again when you are online.");
  }
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.equal(textOf(notice(view)), "Could not reach the server. Try again when you are online.");
});

test("74 to 78: a temporary PIN opens Choose your own PIN with the phone only; Save my PIN changes it", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/login"] = () => [403, { error: "pin_change_required" }];
  const { view, done } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.deepEqual(done.navigated, [["ChoosePin", { phone: "024 412 3456" }]], "no PIN in the route params");

  routes["POST /v1/auth/change-pin"] = () => [200, session([shopId], { role: "salesperson", needsRecoveryCode: undefined })];
  let signedIn = 0;
  const choose = render({ type: app.ChoosePin, props: { params: done.navigated[0][1], onSignedIn: () => { signedIn += 1; } } });
  assert.match(textOf(choose.tree), /Only you should know this PIN\. Your owner can reset it if you forget it\./);
  const [temporary, fresh, again] = pinInputs(choose);
  type(choose, temporary, PIN);
  type(choose, fresh, NEW_PIN);
  assert.equal(submitButton(choose, "Save my PIN").props.disabled, true, "off until the two new PINs match");
  type(choose, again, NEW_PIN);
  assert.equal(submitButton(choose, "Save my PIN").props.disabled, false);
  await submit(choose);
  const change = calls.find((call) => call.path === "/v1/auth/change-pin");
  assert.deepEqual({ phone: change.body.phone, pin: change.body.pin, newPin: change.body.newPin }, { phone: "+233244123456", pin: PIN, newPin: NEW_PIN });
  assert.equal(signedIn, 1);
});

test("78: a wrong temporary PIN is the red line", async () => {
  routes["POST /v1/auth/change-pin"] = () => [401, { error: "invalid_credentials" }];
  const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {} } });
  const [temporary, fresh, again] = pinInputs(choose);
  type(choose, temporary, PIN);
  type(choose, fresh, NEW_PIN);
  type(choose, again, NEW_PIN);
  await submit(choose);
  assert.equal(textOf(errorLine(choose)), "Check the number and PIN, or try again in 15 minutes.");
  assert.equal(pinInputs(choose)[0].props["aria-invalid"], true);
});

test("77: the recovery code is grouped and forgiving; Set new PIN recovers and holds the new code for 76", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  assert.equal(app.formatRecoveryCode("k7mq 4xpd-9twe"), "K7MQ-4XPD-9TWE");
  routes["POST /v1/auth/recover-owner-pin"] = () => [200, { ...session([shopId]), recoveryCode: "K7MQ-4XPD-9TWF" }];
  const navigated = [];
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
  type(view, phoneInput(view), "0244123456");
  const code = inputs(view).find((node) => node.props.autoCapitalize === "characters");
  type(view, code, "k7mq4xpd9twe");
  assert.equal(inputs(view).find((node) => node.props.autoCapitalize === "characters").props.value, "K7MQ-4XPD-9TWE");
  const [pin, again] = pinInputs(view);
  type(view, pin, NEW_PIN);
  type(view, again, NEW_PIN);
  await submit(view);
  const recover = calls.find((call) => call.path === "/v1/auth/recover-owner-pin");
  assert.equal(recover.body.recoveryCode, "K7MQ-4XPD-9TWE");
  assert.equal(recover.body.newPin, NEW_PIN);
  assert.deepEqual(navigated, [["RecoveryCode", undefined]], "the code is not in the route params");
  assert.equal(app.heldRecoveryCode(), "K7MQ-4XPD-9TWF");
  app.dropRecoveryCode();
});

test("74 on a new phone: the session's shop is joined and opened, and the untouched local shop is replaced", async () => {
  const local = app.currentShopId();
  const serverShop = "0193a8c0-0000-7000-8000-0000000000b7";
  server.registerShop(serverShop);
  routes["POST /v1/auth/login"] = () => [200, session([serverShop], { role: "salesperson", needsRecoveryCode: undefined })];
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.equal(app.currentShopId(), serverShop, "the joined shop is open");
  const shops = (await app.listShops()).map((shop) => shop.id);
  assert.deepEqual(shops, [serverShop], "the untouched first-run shop is gone");
  assert.ok(!(await Dexie.getDatabaseNames()).some((name) => name.endsWith(local)), "its database is deleted");
  assert.equal(app.takeStartRoute(), null, "Home after the remount");
});

test("74 on a phone whose own shop has records: the server shop is added beside it", async () => {
  const local = app.currentShopId();
  await app.recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  const serverShop = "0193a8c0-0000-7000-8000-0000000000b8";
  server.registerShop(serverShop);
  routes["POST /v1/auth/login"] = () => [200, session([serverShop])];
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.equal(app.currentShopId(), serverShop);
  assert.deepEqual((await app.listShops()).map((shop) => shop.id).sort(), [local, serverShop].sort());
});
