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
// B1 (5 Dec 2026): on 74 the wrong phone or PIN line has a second line for someone removed from the shop.
const WRONG_74_OWNER = "Check the number and PIN, or try again in 15 minutes.If you were removed from this shop, ask your owner.";
const WRONG_74 = WRONG_74_OWNER + "If your shop’s server was reset, ask your owner.";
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
  const { id } = await app.startShops();
  // The phone belongs to the person in the sign-in replies (src/db/shopOpener.js).
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture("login").response.userId });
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
  // Wait for the whole submit (a join, open and delete can outlast a fixed number of settle rounds).
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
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
  assert.deepEqual(Object.keys(login.body).sort(), ["deviceId", "deviceName", "knownRoles", "phone", "pin"]);
  assert.equal(login.body.phone, "+233244123456");
  assert.equal(done.signedIn, 1, "the flow is left (back to where it was opened)");
  assert.equal(app.getAuthState().state, "signedIn");
  // The sync after sign-in runs on its own (push, then pull): wait for the pull call, up to 8 seconds.
  const pullSeen = () => calls.slice(calls.indexOf(login) + 1).some((call) => call.path === "/v1/sync/pull");
  for (let waited = 0; !pullSeen() && waited < 8000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  const after = calls.slice(calls.indexOf(login) + 1).map((call) => call.path);
  assert.ok(after.includes("/v1/sync/pull"), `pulled after sign-in (waited 8 seconds): ${after.join(", ")}`);
  const pushAt = after.indexOf("/v1/sync/push");
  if (pushAt >= 0) assert.ok(pushAt < after.indexOf("/v1/sync/pull"), "push before pull");
});

for (const [name, why] of [["wrong PIN", "wrong"], ["unknown number", "unknown"], ["locked user", "locked"]]) {
  test(`74: ${name} shows the one red line, the PIN boxes red, and the form kept (${why})`, async () => {
    routes["POST /v1/auth/login"] = () => [401, { error: "invalid_credentials" }];
    const { view, done } = signIn();
    await fillSignIn(view);
    await submit(view);
    assert.equal(textOf(errorLine(view)), WRONG_74);
    assert.equal(pinInputs(view)[0].props["aria-invalid"], true);
    assert.equal(pinInputs(view)[0].props.value, PIN, "the form is kept");
    assert.equal(done.signedIn, 0);
    assert.equal(app.getAuthState().state, "signedOut");
    // Fixed (a digit changed): the line goes at once.
    type(view, pinInputs(view)[0], "48291");
    assert.equal(errorLine(view), undefined);
  });
}

test("74 offers reconnect on the first wrong answer only for the remembered owner’s number", async () => {
  const shop = { id: app.currentShopId(), name: "Market", country: "GH" };
  const owner = { userId: "owner", role: "owner", phone: "+233244123456", shopIds: [shop.id], name: "Ama" };
  await app.rememberOwner(shop, owner);
  await app.rememberShopAccounts([shop.id], owner);
  routes["POST /v1/auth/login"] = () => [401, { error: "invalid_credentials" }];
  const { view, done } = signIn();
  const reconnect = () => [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === "Connect my shop again");
  await fillSignIn(view);
  await submit(view);
  assert.equal(textOf(errorLine(view)), WRONG_74_OWNER);
  assert.equal(reconnect().props["data-look"], "other");
  reconnect().props.onClick();
  assert.equal(done.navigated[0][0], "ReconnectShop");
  assert.equal(done.navigated[0][1].owner.ownerPhone, owner.phone);
  assert.equal(JSON.stringify(done.navigated).includes(PIN), false);

  await fillSignIn(view, "0208765432");
  assert.equal(reconnect(), undefined);
  await submit(view);
  assert.equal(textOf(errorLine(view)), WRONG_74);
  assert.equal(reconnect(), undefined);

  await app.rememberShopAccounts([shop.id], { userId: "seller", role: "salesperson" }, { replace: true });
  await fillSignIn(view);
  await submit(view);
  assert.equal(textOf(errorLine(view)), WRONG_74);
  assert.equal(reconnect(), undefined);
});

// UI polish 3, item 7: too_many_attempts is a server answer now (red, below); a reply with no code is not.
test("74: a failure with no answer (or no error code) is the amber notice, never red", async () => {
  for (const reply of [[503, undefined]]) {
    routes["POST /v1/auth/login"] = () => reply;
    const { view } = signIn();
    await fillSignIn(view);
    await submit(view);
    assert.equal(errorLine(view), undefined);
    assert.equal(textOf(notice(view)), "Could not reach the server. Check your connection and try again.");
  }
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.equal(textOf(notice(view)), "Could not reach the server. Check your connection and try again.");
});

test("74 to 78: a temporary PIN opens Choose your own PIN with the phone only; Save my PIN changes it", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/login"] = () => [403, { error: "pin_change_required" }];
  const { view, done } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.deepEqual(done.navigated, [["ChoosePin", { phone: "244123456" }]], "no PIN in the route params (the phone as the field holds it, UI polish 3)");
  assert.equal(app.heldTemporaryPin(), PIN, "held in memory for 78");

  routes["POST /v1/auth/change-pin"] = () => [200, session([shopId], { role: "salesperson", needsRecoveryCode: undefined })];
  let signedIn = 0;
  const choose = render({ type: app.ChoosePin, props: { params: done.navigated[0][1], onSignedIn: () => { signedIn += 1; } } });
  assert.match(textOf(choose.tree), /Only you should know this PIN\. Your owner can reset it if you forget it\./);
  assert.equal(pinInputs(choose).length, 2, "no Temporary PIN box");
  assert.doesNotMatch(textOf(choose.tree), /Temporary PIN/);
  const [fresh, again] = pinInputs(choose);
  type(choose, fresh, NEW_PIN);
  assert.equal(submitButton(choose, "Save my PIN").props.disabled, true, "off until the two new PINs match");
  type(choose, again, NEW_PIN);
  assert.equal(submitButton(choose, "Save my PIN").props.disabled, false);
  await submit(choose);
  const change = calls.find((call) => call.path === "/v1/auth/change-pin");
  assert.deepEqual({ phone: change.body.phone, pin: change.body.pin, newPin: change.body.newPin }, { phone: "+233244123456", pin: PIN, newPin: NEW_PIN });
  assert.equal(signedIn, 1);
  assert.equal(app.heldTemporaryPin(), "", "gone once used");
});

// 78 as it opens from 74: the temporary PIN is held in memory.
function choosePin(props = {}) {
  app.holdTemporaryPin(PIN);
  const view = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, ...props } });
  flushEffects(view, { tracked: true }); // the mount effect, as React runs it
  return view;
}

test("78: a temporary PIN that no longer works goes back to Sign in with the red line", async () => {
  routes["POST /v1/auth/change-pin"] = () => [401, { error: "invalid_credentials" }];
  const back = [];
  const choose = choosePin({ onSignInAgain: (params) => back.push(params) });
  const [fresh, again] = pinInputs(choose);
  type(choose, fresh, NEW_PIN);
  type(choose, again, NEW_PIN);
  await submit(choose);
  assert.deepEqual(back, [{ phone: "0244123456", failure: { kind: "wrong" } }]);
  assert.equal(app.heldTemporaryPin(), "");
  const { view } = signIn({ params: back[0] });
  assert.equal(textOf(errorLine(view)), WRONG_74);
  assert.equal(pinInputs(view)[0].props["aria-invalid"], true);
});

test("78: invalid_newPin is the red line under the new PIN boxes; the person stays and can type again", async () => {
  routes["POST /v1/auth/change-pin"] = () => [400, { error: "invalid_newPin" }];
  const back = [];
  const choose = choosePin({ onSignInAgain: (params) => back.push(params) });
  const [fresh, again] = pinInputs(choose);
  type(choose, fresh, NEW_PIN);
  type(choose, again, NEW_PIN);
  await submit(choose);
  assert.equal(textOf(errorLine(choose)), "Choose a different 6-digit PIN.");
  assert.deepEqual(back, []);
  assert.equal(app.heldTemporaryPin(), PIN);
  type(choose, pinInputs(choose)[0], "");
  assert.equal(errorLine(choose), undefined, "gone once the PIN is changed");
});

test("78: reloaded mid-flow, the temporary PIN is gone: back to Sign in with the reason", () => {
  const tab = new Map();
  const before = globalThis.sessionStorage;
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { setItem: (key, value) => tab.set(key, value), getItem: (key) => tab.get(key) ?? null, removeItem: (key) => tab.delete(key) } });
  try {
    app.holdTemporaryPin(PIN);
    assert.doesNotMatch(JSON.stringify([...tab]), new RegExp(PIN), "the tab keeps a flag, never the PIN");
    assert.equal(app.pinChangeInterrupted(), false, "the PIN is still held");
    // A reload: the memory is empty, the tab's flag stays.
    const flag = [...tab];
    app.dropTemporaryPin();
    for (const [key, value] of flag) tab.set(key, value);
    assert.equal(app.pinChangeInterrupted(), true);

    const back = [];
    const choose = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, onSignInAgain: (params) => back.push(params) } });
    flushEffects(choose);
    assert.deepEqual(back, [{ phone: "0244123456", notice: "temporaryPin" }]);
    const { view } = signIn({ params: back[0] });
    assert.match(textOf(view.tree), /Sign in again with your temporary PIN\./);
    flushEffects(view);
    assert.equal(app.pinChangeInterrupted(), false, "said once");
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: before });
  }
});

test("78: leaving the screen drops the temporary PIN", () => {
  app.holdTemporaryPin(PIN);
  const choose = render({ type: app.ChoosePin, props: { params: {}, onBack() {}, onSignedIn() {} } });
  flushEffects(choose, { tracked: true });
  assert.equal(app.heldTemporaryPin(), PIN);
  for (const instance of choose.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();
  assert.equal(app.heldTemporaryPin(), "");
});

test("78: Sign in takes its place, reusing the Sign in behind it; Home stays under a lone 78", () => {
  const notice = { notice: "temporaryPin" };
  const behind = app.pushRoute(app.pushRoute(app.createRouteState("Home"), "SignIn", { phone: "1" }), "ChoosePin", {});
  const reused = app.signInAgainState(behind, notice);
  assert.deepEqual([reused.current, reused.params, reused.history.map((entry) => entry.current)], ["SignIn", { phone: "1", ...notice }, ["Home"]]);
  const lone = app.signInAgainState(app.createRouteState("ChoosePin"), notice);
  assert.deepEqual([lone.current, lone.history.map((entry) => entry.current)], ["SignIn", ["Sell"]], "layout_v2 point 12: the start (Sell) is under it, not Home");
});

// Contract 78, AFTER A SUPPORT RESET (26 Dec 2026): the change-pin reply brings an owner a new code, once.
async function savePin(choose) {
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);
}

test("78: a reply with a new recovery code opens 76 with it; Done goes to Home; it is stored nowhere and no reminder is left", async () => {
  app.resetBrowserBack();
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/change-pin"] = () => [200, session([shopId], { role: "owner", needsRecoveryCode: false, recoveryCode: CODE })];
  let flow = app.pushRoute(app.pushRoute(app.createRouteState("Home"), "SignIn", {}), "ChoosePin", { phone: "0244123456" });
  let left = 0;
  const choose = choosePin({ onSignedIn: () => { left += 1; }, onNavigate: (route, params) => { flow = app.pushRoute(flow, route, params); } });
  await savePin(choose);
  assert.equal(left, 0, "not Home yet");
  assert.equal(flow.current, "RecoveryCode");
  assert.doesNotMatch(JSON.stringify(flow), /K7MQ/, "the code is not in the route state");
  // 76 takes 78's place, as in the app: 78 is gone, and with it its own hold on the phone back (it had no Back).
  for (const instance of choose.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();

  const code = render({ type: app.RecoveryCode, props: { onDone: () => { flow = app.leaveAuthFlowState(flow); }, clipboard: { writeText: async () => {} } } });
  flushEffects(code, { tracked: true });
  assert.equal(textOf([...walk(code.tree)].find((node) => node.props?.["data-recovery-code"] !== undefined)), CODE);
  assert.equal(globalThis.__posBrowserBack.handlers.length, 1, "the phone back is held on 76");
  const stored = await everythingStored();
  assert.ok(stored.includes("+233244123456"), "the check reads the real stores");
  assert.doesNotMatch(stored, new RegExp(`K7MQ|${PIN}|${NEW_PIN}`));
  [...walk(code.tree)].find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  code.rerender();
  [...walk(code.tree)].find((node) => node.type === "button" && textOf(node) === "Done").props.onClick();
  assert.equal(flow.current, "Home");
  assert.equal(app.heldRecoveryCode(), "", "dropped after Done");
  assert.equal(app.getAuthState().needsRecoveryCode, false, "no reminder");
  assert.equal((await app.appDb.meta.get("auth")).needsRecoveryCode, false, "nor after a restart");
});

test("78: a reply without a code goes straight on, as before", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/change-pin"] = () => [200, session([shopId], { role: "owner", needsRecoveryCode: false })];
  let left = 0;
  const navigated = [];
  await savePin(choosePin({ onSignedIn: () => { left += 1; }, onNavigate: (...args) => navigated.push(args) }));
  assert.equal(left, 1);
  assert.deepEqual(navigated, []);
  assert.equal(app.heldRecoveryCode(), "");
});

test("78 on a new phone: the joined shop opens on 76 when the reply has a code, on Home when it has none", async () => {
  for (const [serverShop, recoveryCode, start] of [["0193a8c0-0000-7000-8000-0000000000c1", CODE, "RecoveryCode"], ["0193a8c0-0000-7000-8000-0000000000c2", undefined, null]]) {
    server.registerShop(serverShop);
    routes["POST /v1/auth/change-pin"] = () => [200, session([serverShop], { role: "owner", needsRecoveryCode: false, recoveryCode })];
    await savePin(choosePin({ onSignInAgain: () => assert.fail("signed in"), onNavigate: () => assert.fail("the remount opens it") }));
    assert.equal(app.currentShopId(), serverShop);
    assert.equal(app.takeStartRoute(), start);
    assert.equal(app.heldRecoveryCode(), recoveryCode ?? "");
    app.dropRecoveryCode();
  }
});

// Contract 78, THE NEW CODE IS NEVER LOST UNSEEN (a), 26 Dec 2026: on 78 and on 77 the PIN is saved and the
// code received, then the shop cannot be fetched.
async function fillForgot(view) {
  type(view, phoneInput(view), "0244123456");
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "characters"), "K7MQ4XPD9TWF");
  type(view, pinInputs(view)[0], NEW_PIN);
  type(view, pinInputs(view)[1], NEW_PIN);
  await submit(view);
}

// The architect, 30 Dec 2026: the owner who may only look has a recovery code of his own.
for (const [screen, path, id] of [["78", "change-pin", "c5"], ["77", "recover-owner-pin", "c6"]]) {
  test(`${screen}, the owner who may only look: his new code opens 76, on a new phone and with his shop open; it is stored nowhere`, async () => {
    const serverShop = `0193a8c0-0000-7000-8000-0000000000${id}`;
    server.registerShop(serverShop);
    routes[`POST /v1/auth/${path}`] = () => [200, session([serverShop], { role: "viewer", capabilities: ["view_reports"], recoveryCode: CODE })];
    const save = (onNavigate) => (path === "change-pin" ? savePin(choosePin({ onNavigate, onSignedIn: () => assert.fail("76 comes first") }))
      : fillForgot(render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate } })));
    try {
      await save(() => assert.fail("the remount opens it"));
      assert.deepEqual(calls.find((call) => call.path === `/v1/auth/${path}`).body.knownRoles, ["owner", "salesperson", "viewer"]);
      assert.equal(app.currentShopId(), serverShop);
      assert.equal(app.takeStartRoute(), "RecoveryCode");
      assert.equal(app.heldRecoveryCode(), CODE);
      const stored = await everythingStored();
      assert.ok(stored.includes("+233244123456"), "the check reads the real stores");
      assert.doesNotMatch(stored, /K7MQ/);

      const navigated = [];
      await save((...args) => navigated.push(args[0]));
      assert.deepEqual(navigated, ["RecoveryCode"], "his shop is open already");
    } finally {
      app.dropRecoveryCode();
    }
  });
}

for (const [screen, path, name] of [["78", "change-pin", "ChoosePin"], ["77", "recover-owner-pin", "ForgotPin"]]) {
  test(`${screen} on a new phone, the shop fetch fails: 76 opens with the code, Done goes to Sign in with its usual line`, async () => {
    app.resetBrowserBack();
    const local = app.currentShopId();
    const serverShop = "0193a8c0-0000-7000-8000-0000000000c3";
    server.registerShop(serverShop);
    routes[`POST /v1/auth/${path}`] = () => [200, session([serverShop], { role: "owner", needsRecoveryCode: false, recoveryCode: CODE })];
    routes["GET /v1/sync/pull"] = () => [503, undefined];
    let flow = app.pushRoute(app.pushRoute(app.createRouteState("Home"), "SignIn", { phone: "1" }), name, { phone: "0244123456" });
    const props = { params: flow.params, onNavigate: (route, params) => { flow = app.pushRoute(flow, route, params); }, onSignedIn: () => assert.fail("76 comes first"), onSignInAgain: () => assert.fail("76 comes first") };
    if (name === "ChoosePin") await savePin(choosePin(props));
    else await fillForgot(render({ type: app.ForgotPin, props }));

    assert.equal(app.currentShopId(), local, "the shop was not opened");
    assert.equal(flow.current, "RecoveryCode");
    assert.equal(flow.params.thenSignIn, true);
    assert.equal(flow.params.notSignedIn, undefined, "not the line about another person");
    assert.doesNotMatch(JSON.stringify(flow), /K7MQ/, "the code is not in the route state");
    assert.equal(app.getAuthState().state, "signedIn", "the new PIN works, the session is saved");
    assert.equal(app.takeStartRoute(), null);

    const code = render({ type: app.RecoveryCode, props: { onDone: () => { flow = app.backToSignInState(flow, app.recoveryDoneParams(flow.params)); }, clipboard: { writeText: async () => {} } } });
    flushEffects(code, { tracked: true });
    assert.equal(textOf([...walk(code.tree)].find((node) => node.props?.["data-recovery-code"] !== undefined)), CODE);
    assert.equal(errorLine(code), undefined);
    const stored = await everythingStored();
    assert.ok(stored.includes("+233244123456"), "the check reads the real stores");
    assert.doesNotMatch(stored, new RegExp(`K7MQ|${PIN}|${NEW_PIN}`));
    [...walk(code.tree)].find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
    code.rerender();
    [...walk(code.tree)].find((node) => node.type === "button" && textOf(node) === "Done").props.onClick();
    assert.equal(app.heldRecoveryCode(), "", "dropped on Done");
    assert.deepEqual([flow.current, flow.history.map((entry) => entry.current)], ["SignIn", ["Home"]]);
    const { view } = signIn({ params: flow.params });
    assert.equal(textOf(notice(view)), "Could not reach the server. Check your connection and try again.");
    assert.equal(errorLine(view), undefined);
  });
}

test("a shop that cannot be opened after the join leaves no start route behind (76 without its code)", async () => {
  const serverShop = "0193a8c0-0000-7000-8000-0000000000c4";
  const failing = app.afterSignIn({ shopIds: [serverShop] }, { next: "RecoveryCode", join: async () => {}, lastUsed: async () => serverShop, open: async () => { throw new Error("not opened"); } });
  await assert.rejects(failing, /not opened/);
  assert.equal(app.takeStartRoute(), null);
});

// ROLE IN THE SERVER REPLY (26 Dec 2026): the role of the 403 decides the wording of 78.
test("74 to 78: the reply’s role decides the top line and the note; without it, what this phone kept", async () => {
  const NOTE = /Only you should know this PIN\. Your owner can reset it if you forget it\./;
  const OWNER_LINE = "StoreKeeper support gave you a temporary PIN. Choose your own PIN to continue.";
  const SALES_LINE = "Your owner gave you a temporary PIN. Choose your own PIN to continue.";
  const shopId = app.currentShopId();
  async function opened(role) {
    routes["POST /v1/auth/login"] = () => [403, { error: "pin_change_required", ...(role && { role }) }];
    const { view, done } = signIn();
    await fillSignIn(view);
    await submit(view);
    const [[route, params]] = done.navigated;
    assert.equal(route, "ChoosePin");
    const tree = choosePin({ params }).tree;
    const text = textOf(tree).replace(/\s+/g, " ");
    assert.ok([...walk(tree)].some((node) => ["b", "strong", "span"].includes(node.type) && textOf(node).trim() === "temporary PIN."), "the words of their own, in bold");
    return { params, owner: text.includes(OWNER_LINE), sales: text.includes(SALES_LINE), note: NOTE.test(text) };
  }
  const asOwner = { owner: true, sales: false, note: false };
  const asSales = { owner: false, sales: true, note: true };
  const phone = "244123456";
  // Nobody ever signed in here.
  assert.deepEqual(await opened("owner"), { params: { phone, role: "owner" }, ...asOwner });
  assert.deepEqual(await opened("salesperson"), { params: { phone, role: "salesperson" }, ...asSales });
  assert.deepEqual(await opened(undefined), { params: { phone }, ...asSales }, "an older server, not known here");
  assert.deepEqual(await opened("something"), { params: { phone }, ...asSales }, "an unknown role is no role");
  // Kept here as an owner's number: the fallback, and the reply still wins over it.
  await app.rememberShopAccounts([shopId], { userId: "me", role: "owner", phone: "+233244123456" }, { replace: true });
  assert.deepEqual(await opened(undefined), { params: { phone }, ...asOwner });
  assert.deepEqual(await opened("salesperson"), { params: { phone, role: "salesperson" }, ...asSales });
});

test("74 to 78, the owner who may only look: the confirmed words, and nothing of an owner who can reset the PIN", async () => {
  routes["POST /v1/auth/login"] = () => [403, { error: "pin_change_required", role: "viewer" }];
  const { view, done } = signIn();
  await fillSignIn(view);
  await submit(view);
  const [[, params]] = done.navigated;
  const text = textOf(choosePin({ params }).tree).replace(/\s+/g, " ");
  assert.ok(text.includes("You got a temporary PIN. Choose your own now."), text);
  assert.match(text, /Only you should know this PIN\.(?! Your owner)/);
  assert.doesNotMatch(text, /Your owner|support gave|to continue/);
});

test("78: the salesperson note is hidden for a number kept here as an owner’s, and shown to anyone else", async () => {
  const NOTE = /Only you should know this PIN\. Your owner can reset it if you forget it\./;
  const shopId = app.currentShopId();
  const noteShown = () => NOTE.test(textOf(choosePin().tree));
  assert.equal(noteShown(), true, "never signed in here: not known, as before");
  await app.rememberShopAccounts([shopId], { userId: "me", role: "owner", phone: "+233244123456" }, { replace: true });
  assert.equal(noteShown(), false, "an owner");
  await app.rememberShopAccounts([shopId], { userId: "me", role: "owner", phone: "+233208765432" }, { replace: true });
  assert.equal(noteShown(), true, "a salesperson new on the owner’s phone");
  await app.rememberShopAccounts([shopId], { userId: "u-2", role: "salesperson", phone: "+233244123456" }, { replace: true });
  assert.equal(noteShown(), true, "a salesperson");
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

test("74 on a new phone: the session's shop is joined and opened, and the empty local shop is replaced", async () => {
  const local = app.currentShopId();
  const serverShop = "0193a8c0-0000-7000-8000-0000000000b7";
  server.registerShop(serverShop);
  routes["POST /v1/auth/login"] = () => [200, session([serverShop], { role: "salesperson", needsRecoveryCode: undefined })];
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);
  assert.equal(app.currentShopId(), serverShop, "the joined shop is open");
  const shops = (await app.listShops()).map((shop) => shop.id);
  assert.deepEqual(shops, [serverShop], "the empty first-run shop is gone");
  assert.ok(!(await Dexie.getDatabaseNames()).some((name) => name.endsWith(local)), "its database is deleted");
  assert.equal(app.takeStartRoute(), null, "Home after the remount");
});

test("74 on a phone whose own shop has records: the server shop is added beside it, and the owner is asked first (90)", async () => {
  const local = app.currentShopId();
  await app.recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  const serverShop = "0193a8c0-0000-7000-8000-0000000000b8";
  server.registerShop(serverShop);
  routes["POST /v1/auth/login"] = () => [200, session([serverShop])];
  const { view, done } = signIn();
  await fillSignIn(view);
  await submit(view);
  // Wiring 90: the server shop opens only after the owner's answer.
  assert.equal(app.currentShopId(), local);
  assert.equal(app.localRecordsQuestion()?.target, serverShop);
  assert.equal(done.signedIn, 0, "the question stays over Sign in");
  assert.deepEqual((await app.listShops()).map((shop) => shop.id).sort(), [local, serverShop].sort());
  app.dropLocalRecordsQuestion();
});

// ---- Sign-in item 3: 75 Connect my shop, 76 Your recovery code, Settings > New recovery code ----

const CODE = "K7MQ-4XPD-9TWE";

function registerReply(shopIds) {
  return { ...fixture("register-shop").response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds, recoveryCode: CODE };
}

test("75: Connect my shop registers the open shop (id, name, country), keeps the tokens, starts sync and opens 76", async () => {
  const shopId = app.currentShopId();
  await app.saveShopName("Ama’s Provision Store");
  server.registerShop(shopId);
  routes["POST /v1/auth/register-shop"] = () => [201, registerReply([shopId])];
  const navigated = [];
  const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
  assert.match(textOf(view.tree), /Your shop is only on this phone\. Connect it to keep a safe copy online and use it on more phones\./);
  assert.match(textOf(view.tree), /Ama’s Provision Store/);
  assert.match(textOf(view.tree), /Ghana/);
  const button = () => submitButton(view, "Connect my shop");
  assert.equal(button().props.disabled, true);
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "words"), "Ama Mensah");
  type(view, phoneInput(view), "024 412 3456");
  const [pin, again] = pinInputs(view);
  type(view, pin, PIN);
  const hints = () => [...walk(view.tree)].filter((node) => node.type?.name === "FieldHint").map((node) => textOf(node));
  type(view, again, "48291");
  assert.deepEqual(hints(), [], "nothing while the second box is still being typed");
  type(view, pinInputs(view)[1], "482910");
  assert.equal(button().props.disabled, true, "off while the two PINs differ");
  assert.deepEqual(hints(), ["The two new PINs do not match."]);
  type(view, pinInputs(view)[1], PIN);
  assert.deepEqual(hints(), []);
  assert.equal(button().props.disabled, false);
  await submit(view);
  const register = calls.find((call) => call.path === "/v1/auth/register-shop");
  assert.deepEqual(
    { shopId: register.body.shopId, shopName: register.body.shopName, country: register.body.country, name: register.body.name, phone: register.body.phone, pin: register.body.pin },
    { shopId, shopName: "Ama’s Provision Store", country: "GH", name: "Ama Mensah", phone: "+233244123456", pin: PIN }
  );
  assert.equal(register.body.userId, (await app.getMeta()).localOwnerActorId, "the id already on this shop's records");
  assert.deepEqual(navigated, [["RecoveryCode", undefined]], "no code or PIN in the route params");
  assert.equal(app.getAuthState().state, "signedIn");
  assert.equal(app.getAuthState().name, "Ama Mensah");
  assert.equal(app.heldRecoveryCode(), CODE);
  await settle(view, 6);
  assert.ok(calls.some((call) => call.path === "/v1/sync/pull"), "the engine ran");
  const stored = await app.appDb.meta.get("auth");
  assert.doesNotMatch(JSON.stringify(stored), new RegExp(`${PIN}|${CODE}`), "no PIN or code stored");
  app.dropRecoveryCode();
});

test("75: user_id_taken offers Sign in; invalid_userId does not", async () => {
  for (const [status, error, hasSignIn] of [[409, "user_id_taken", true], [400, "invalid_userId", false]]) {
    routes["POST /v1/auth/register-shop"] = () => [status, { error }];
    const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
    await fillConnect(view);
    await submit(view);
    const link = [...walk(view.tree)].find((node) => node.props?.["data-sign-in-link"] !== undefined);
    assert.equal(Boolean(link), hasSignIn, error);
    // ITEM 18: the action is the app's outlined secondary button, not plain text.
    if (link) {
      assert.equal(link.type?.name, "PosSecondaryButton");
      assert.equal(link.props.type, "button");
    }
  }
});

// UI polish 3, item 7: registration_failed is the phone already registered (red, with Sign in), not offline.
test("75: a refused registration keeps the form and says the number already has an account, with Sign in", async () => {
  routes["POST /v1/auth/register-shop"] = () => [409, { error: "registration_failed" }];
  const navigated = [];
  const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(view, phoneInput(view), "0244123456");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await submit(view);
  assert.equal(textOf(errorLine(view)), "This number already has a StoreKeeper account. Use Sign in.");
  assert.equal(notice(view), undefined);
  assert.equal(pinInputs(view)[0].props.value, PIN);
  [...walk(view.tree)].find((node) => node.props?.["data-sign-in-link"] !== undefined).props.onClick();
  assert.deepEqual(navigated, [["SignIn", { phone: "244123456" }]], "the phone is kept, never the PIN");
});

test("76: the code shows once; Done waits for the tick, then the code is kept nowhere; no Back", async () => {
  app.resetBrowserBack();
  const copied = [];
  let done = 0;
  // The code comes from a real Connect my shop (the same in-memory holder the screens use).
  routes["POST /v1/auth/register-shop"] = () => [201, registerReply([app.currentShopId()])];
  server.registerShop(app.currentShopId());
  const connect = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  type(connect, inputs(connect).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(connect, phoneInput(connect), "0244123456");
  type(connect, pinInputs(connect)[0], PIN);
  type(connect, pinInputs(connect)[1], PIN);
  await submit(connect);

  const view = render({ type: app.RecoveryCode, props: { onDone: () => { done += 1; }, clipboard: { writeText: async (text) => { copied.push(text); } } } });
  flushEffects(view, { tracked: true });
  assert.equal(textOf([...walk(view.tree)].find((node) => node.props?.["data-recovery-code"] !== undefined)), CODE);
  assert.match(textOf(view.tree), /Lost both your PIN and this code\? Contact StoreKeeper support\./);
  assert.equal([...walk(view.tree)].some((node) => node.type === "button" && /Back/.test(textOf(node))), false, "no Back");
  assert.equal(globalThis.__posBrowserBack.handlers.length, 1, "the phone back is held on 76");
  [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === "Copy code").props.onClick();
  assert.deepEqual(copied, [CODE]);
  const doneButton = () => [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === "Done");
  assert.equal(doneButton().props.disabled, true);
  doneButton().props.onClick();
  assert.equal(done, 0);
  [...walk(view.tree)].find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  view.rerender();
  doneButton().props.onClick();
  assert.equal(done, 1);
  assert.equal(app.heldRecoveryCode(), "", "dropped after Done");
});

test("Settings > New recovery code: asks for the PIN, calls new-recovery-code with the bearer, then opens 76", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/login"] = () => [200, session([shopId])];
  const signed = signIn();
  await fillSignIn(signed.view);
  await submit(signed.view);
  routes["POST /v1/auth/new-recovery-code"] = (body) => (body.pin === PIN ? [200, { recoveryCode: CODE }] : [401, { error: "invalid_credentials" }]);
  const navigated = [];
  const view = render({ type: app.NewRecoveryCodeAsk, props: { onCancel() {}, onNavigate: (route, params) => navigated.push([route, params]) } });
  type(view, pinInputs(view)[0], "111111");
  await submit(view);
  assert.equal(textOf(errorLine(view)), "Check the number and PIN, or try again in 15 minutes.");
  type(view, pinInputs(view)[0], PIN);
  assert.equal(errorLine(view), undefined);
  await submit(view);
  const call = calls.filter((entry) => entry.path === "/v1/auth/new-recovery-code").at(-1);
  assert.deepEqual(call.body, { pin: PIN });
  assert.deepEqual(navigated, [["RecoveryCode", undefined]]);
  assert.equal(app.heldRecoveryCode(), CODE);
  app.dropRecoveryCode();
});

// ---- Sign-in item 7: no PIN or recovery code is ever written to storage (logs: afterEach) ----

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

test("93 keeps the form and all phone data on each failed reconnect", async () => {
  const shop = { id: app.currentShopId(), name: "Market", country: "GH" };
  const account = { userId: "owner", role: "owner", phone: "+233244123456", shopIds: [shop.id], name: "Ama" };
  await app.rememberOwner(shop, account);
  await app.rememberShopAccounts([shop.id], account);
  const owner = { ownerName: account.name, ownerPhone: account.phone, shopName: shop.name, country: shop.country };
  let back = 0;
  const view = render({ type: app.ReconnectShop, props: { owner, onBack: () => { back += 1; }, onReconnected: () => assert.fail("stays on 93") } });
  const submitControl = () => submitButton(view, "Connect my shop again");
  assert.equal(submitControl().props.disabled, true);
  assert.match(textOf(view.tree), /Choose a PIN and type it again\./);
  assert.equal(inputs(view).find((node) => node.props.autoCapitalize === "words").props.value, "Ama");
  type(view, pinInputs(view)[0], NEW_PIN);
  type(view, pinInputs(view)[1], PIN);
  assert.equal(submitControl().props.disabled, true);
  type(view, pinInputs(view)[1], NEW_PIN);
  assert.equal(submitControl().props.disabled, false);

  const before = await everythingStored();
  for (const [status, code, wording] of [
    [409, "user_id_taken", "This shop already has a StoreKeeper account. Use Sign in."],
    [409, "registration_failed", "This shop could not be connected from this phone. Contact support."],
    [400, "invalid_userId", "This shop could not be connected from this phone. Contact support."],
    [409, "phone_in_use", "This number already has a StoreKeeper account. Use Sign in."],
    [503, null, "Could not reach the server. Check your connection and try again."]
  ]) {
    routes["POST /v1/auth/register-shop"] = (body) => [status, code ? { error: code, detail: body } : undefined];
    await submit(view);
    assert.equal(textOf(code ? errorLine(view) : notice(view)), wording);
    const signInLink = [...walk(view.tree)].find((node) => node.props?.["data-sign-in-link"] !== undefined);
    assert.equal(Boolean(signInLink), code === "user_id_taken");
    signInLink?.props.onClick();
    assert.equal(await everythingStored(), before);
    assert.equal(pinInputs(view)[0].props.value === NEW_PIN, true);
  }
  assert.equal(back, 1);
});

test("after every flow (connect, sign in, PIN change, recovery, new code), no PIN or code is in any database", async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  routes["POST /v1/auth/register-shop"] = () => [201, registerReply([shopId])];
  const connect = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  type(connect, inputs(connect).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(connect, phoneInput(connect), "0244123456");
  type(connect, pinInputs(connect)[0], PIN);
  type(connect, pinInputs(connect)[1], PIN);
  await submit(connect);
  app.dropRecoveryCode();

  routes["POST /v1/auth/login"] = () => [200, session([shopId])];
  const { view } = signIn();
  await fillSignIn(view);
  await submit(view);

  routes["POST /v1/auth/change-pin"] = () => [200, session([shopId])];
  const choose = choosePin();
  type(choose, pinInputs(choose)[0], NEW_PIN);
  type(choose, pinInputs(choose)[1], NEW_PIN);
  await submit(choose);

  routes["POST /v1/auth/recover-owner-pin"] = () => [200, { ...session([shopId]), recoveryCode: "K7MQ-4XPD-9TWF" }];
  const forgot = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  type(forgot, phoneInput(forgot), "0244123456");
  type(forgot, inputs(forgot).find((node) => node.props.autoCapitalize === "characters"), "K7MQ4XPD9TWE");
  type(forgot, pinInputs(forgot)[0], NEW_PIN);
  type(forgot, pinInputs(forgot)[1], NEW_PIN);
  await submit(forgot);
  app.dropRecoveryCode();

  routes["POST /v1/auth/new-recovery-code"] = () => [200, { recoveryCode: "K7MQ-4XPD-9TWG" }];
  const ask = render({ type: app.NewRecoveryCodeAsk, props: { onCancel() {}, onNavigate() {} } });
  type(ask, pinInputs(ask)[0], NEW_PIN);
  await submit(ask);
  app.dropRecoveryCode();

  const stored = await everythingStored();
  assert.ok(stored.includes("refreshToken"), "the dump really holds the auth record");
  assert.doesNotMatch(stored, new RegExp(`${PIN}|${NEW_PIN}`), "no PIN stored");
  assert.doesNotMatch(stored, /K7MQ-?4XPD-?9TW[EFG]/, "no recovery code stored");
  assert.equal(app.heldRecoveryCode(), "");
});

// ---- UI polish 3, item 3: "Could not reach the server" is the soft amber notice ----

const classSet = (node) => new Set(String(node?.props?.className ?? "").split(/\s+/).filter(Boolean));

test("74: an offline failure renders the amber notice; a wrong PIN renders the red error, not the notice", async () => {
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  const offline = signIn();
  await fillSignIn(offline.view);
  await submit(offline.view);
  const amber = notice(offline.view);
  assert.ok(amber, "the notice is shown");
  assert.notEqual(amber.props["data-amber-notice"], undefined, "it is the amber notice");
  for (const name of ["bg-status-amber-soft", "border-status-amber", "text-status-brown"]) assert.ok(classSet(amber).has(name), `${name} in ${[...classSet(amber)]}`);
  assert.equal(textOf(amber), "Could not reach the server. Check your connection and try again.");
  assert.equal(errorLine(offline.view), undefined);

  app.setAuthFetch(stubFetch());
  routes["POST /v1/auth/login"] = () => [401, { error: "invalid_credentials" }];
  const wrong = signIn();
  await fillSignIn(wrong.view);
  await submit(wrong.view);
  assert.ok(errorLine(wrong.view), "the red error");
  assert.equal(notice(wrong.view), undefined, "not the notice");
});

// ---- UI polish 3, item 4: Copy code shows "Copied" for two seconds (the Copy receipt flag) ----

test("76: Copy code shows Copied for two seconds, then Copy code; a failed copy keeps the label; the code is never logged", async (t) => {
  app.resetBrowserBack();
  app.holdRecoveryCode(CODE);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = render({ type: app.RecoveryCode, props: { onDone() {}, clipboard: { writeText: async () => {} } } });
  const copyButton = () => [...walk(view.tree)].find((node) => node.type === "button" && /^(Copy code|Copied)$/.test(textOf(node)));
  assert.equal(textOf(copyButton()), "Copy code");
  copyButton().props.onClick();
  await Promise.resolve();
  await Promise.resolve();
  view.rerender();
  assert.equal(textOf(copyButton()), "Copied");
  t.mock.timers.tick(1999);
  view.rerender();
  assert.equal(textOf(copyButton()), "Copied");
  t.mock.timers.tick(1);
  view.rerender();
  assert.equal(textOf(copyButton()), "Copy code");

  const failing = render({ type: app.RecoveryCode, props: { onDone() {}, clipboard: { writeText: async () => { throw new Error("denied"); } } } });
  const failButton = () => [...walk(failing.tree)].find((node) => node.type === "button" && /^(Copy code|Copied)$/.test(textOf(node)));
  failButton().props.onClick();
  await Promise.resolve();
  await Promise.resolve();
  failing.rerender();
  assert.equal(textOf(failButton()), "Copy code");
  assert.equal(textOf(failing.tree).includes("denied"), false, "nothing else is shown");
  for (const line of logged) assert.equal(line.includes(CODE), false, "the code is not in any log call");
  t.mock.timers.reset();
  app.dropRecoveryCode();
});

// ---- UI polish 3, item 5: placeholders, and the prefixed phone field holds the national digits ----

const placeholderOf = (node) => node?.props?.placeholder;

test("74, 75, 77: name, phone and recovery code have placeholders; PIN boxes have none", async () => {
  const sign = signIn().view;
  assert.equal(placeholderOf(phoneInput(sign)), "24 123 4567");
  const connect = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  assert.equal(placeholderOf(inputs(connect).find((node) => node.props.autoCapitalize === "words")), "For example: Ama");
  assert.equal(placeholderOf(phoneInput(connect)), "24 123 4567");
  const forgot = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  assert.equal(placeholderOf(phoneInput(forgot)), "24 123 4567");
  assert.equal(placeholderOf(inputs(forgot).find((node) => node.props.autoCapitalize === "characters")), "XXXX-XXXX-XXXX");
  for (const view of [sign, connect, forgot]) {
    for (const pin of pinInputs(view)) assert.equal(placeholderOf(pin), undefined, "no placeholder on PIN boxes");
    for (const input of inputs(view).filter((node) => node.props.inputMode !== "numeric" && node.props.type !== "checkbox")) {
      assert.notEqual(input.props["data-example-placeholder"], undefined, "grey like the other examples");
    }
  }
});

test("74: +233…, 233… and 0… all show the national digits and send the same number", async () => {
  const sent = [];
  for (const typed of ["+233598368442", "233598368442", "0598368442", "+233 59 836 8442"]) {
    routes["POST /v1/auth/login"] = (body) => { sent.push(body.phone); return [401, { error: "invalid_credentials" }]; };
    const { view } = signIn();
    type(view, phoneInput(view), typed);
    assert.equal(phoneInput(view).props.value, typed.startsWith("0") ? typed : "598368442", typed + " (a typed trunk 0 stays visible until blur, the sent value is the same)");
    type(view, pinInputs(view)[0], PIN);
    await submit(view);
  }
  assert.deepEqual(sent, Array(4).fill("+233598368442"));
});

test("nationalPhoneDigits: typing digit by digit, a trunk 0 and Nigeria", async () => {
  const { nationalPhoneDigits } = await loadJsx("src/pos/PhoneField.jsx");
  let shown = "";
  for (const char of "+233598368442") shown = nationalPhoneDigits(shown + char, "GH");
  assert.equal(shown, "598368442", "typed one key at a time with the plus");
  shown = "";
  for (const char of "0598368442") shown = nationalPhoneDigits(shown + char, "GH");
  assert.equal(shown, "598368442");
  assert.equal(nationalPhoneDigits("0", "GH"), "");
  assert.equal(nationalPhoneDigits("00233598368442", "GH"), "598368442");
  assert.equal(nationalPhoneDigits("+2348031234567", "NG"), "8031234567");
  assert.equal(nationalPhoneDigits("08031234567", "NG"), "8031234567");
});

// ---- UI polish 3, item 6: the recovery code field types the hyphens for you ----

test("77: typing, pasting and backspace in the recovery code field", async () => {
  const { nextRecoveryCode } = await loadJsx("src/pos/RecoveryCodeField.jsx");
  let shown = "";
  for (const char of "em8swxs55gey") shown = nextRecoveryCode(shown, shown + char);
  assert.equal(shown, "EM8S-WXS5-5GEY", "12 characters typed one by one");
  assert.equal(nextRecoveryCode(shown, `${shown}Z`), "EM8S-WXS5-5GEY", "stops at 12");
  let partial = "";
  for (const char of "em8s") partial = nextRecoveryCode(partial, partial + char);
  assert.equal(partial, "EM8S-", "the hyphen comes by itself after four");
  assert.equal(nextRecoveryCode(partial, `${partial}-`), "EM8S-", "a typed hyphen is not doubled");
  assert.equal(nextRecoveryCode(partial, "EM8S"), "EM8", "backspace over the hyphen removes the character before it");
  assert.equal(nextRecoveryCode("EM8S-W", "EM8S-"), "EM8S", "backspace after a hyphen leaves no stuck hyphen");
  for (const paste of ["em8s-wxs5-5gey", "EM8S WXS5 5GEY", " em8s wxs5-5GEY ", "em8sWXS55gey"]) assert.equal(nextRecoveryCode("", paste), "EM8S-WXS5-5GEY", paste);
  assert.equal(nextRecoveryCode("", "e!m8s_w.x"), "EM8S-WX", "characters that cannot be in a code are dropped");
});

test("77: the field's attributes; Set new PIN waits for 12 characters and both PINs", async () => {
  routes["POST /v1/auth/recover-owner-pin"] = () => [401, { error: "invalid_credentials" }];
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  const code = () => inputs(view).find((node) => node.props.autoCapitalize === "characters");
  assert.deepEqual(
    { autoCorrect: code().props.autoCorrect, spellCheck: code().props.spellCheck, autoComplete: code().props.autoComplete, placeholder: code().props.placeholder },
    { autoCorrect: "off", spellCheck: false, autoComplete: "off", placeholder: "XXXX-XXXX-XXXX" }
  );
  const classes = classSet(code());
  assert.ok(classes.has("font-mono") && classes.has("h-14"), "monospace, 56px");
  const button = () => submitButton(view, "Set new PIN");
  type(view, phoneInput(view), "0244123456");
  const [pin, again] = pinInputs(view);
  type(view, pin, NEW_PIN);
  type(view, again, NEW_PIN);
  type(view, code(), "em8swxs55ge");
  assert.equal(code().props.value, "EM8S-WXS5-5GE");
  assert.equal(button().props.disabled, true, "11 characters");
  type(view, code(), `${code().props.value}y`);
  assert.equal(button().props.disabled, false, "12 characters and matching PINs");
  type(view, pinInputs(view)[1], "905173");
  assert.equal(button().props.disabled, true, "the PINs differ");
  type(view, pinInputs(view)[1], NEW_PIN);
  await submit(view);
  assert.equal(calls.find((call) => call.path === "/v1/auth/recover-owner-pin").body.recoveryCode, "EM8S-WXS5-5GEY", "sent as before");
  for (const line of logged) assert.equal(/EM8S/.test(line), false, "the code is not logged");
});

// ---- UI polish 3, item 7: a refusal the server answered with is red and honest; no answer is amber ----

async function fillConnect(view) {
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "words"), "Ama");
  type(view, phoneInput(view), "0244123456");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
}

const CONNECT_CASES = [
  [[409, { error: "registration_failed" }], "This number already has a StoreKeeper account. Use Sign in."],
  [[409, { error: "user_id_taken" }], "This shop already has a StoreKeeper account. Use Sign in."],
  [[400, { error: "invalid_userId" }], "This shop could not be connected from this phone. Contact support."],
  [[400, { error: "invalid_name" }], "Check your name."],
  [[400, { error: "invalid_phone" }], "Check your phone number."],
  [[400, { error: "invalid_pin" }], "Check your PIN. It must be 6 digits."],
  [[429, { error: "too_many_attempts" }], "Too many tries. Wait a few minutes, then try again."],
  [[403, { error: "device_revoked" }], "We could not connect your shop. Try again in a moment. If it keeps happening, contact support."],
  [[400, { error: "invalid_shopName" }], "We could not connect your shop. Try again in a moment. If it keeps happening, contact support."],
  [[418, { error: "some_new_code" }], "We could not connect your shop. Try again in a moment. If it keeps happening, contact support."]
];

test("75: offline is the amber notice; each server code gives its red sentence; an unknown code the generic one", async () => {
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  const offline = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  await fillConnect(offline);
  await submit(offline);
  assert.notEqual(notice(offline)?.props["data-amber-notice"], undefined);
  assert.equal(errorLine(offline), undefined);
  app.setAuthFetch(stubFetch());
  for (const [reply, sentence] of CONNECT_CASES) {
    routes["POST /v1/auth/register-shop"] = () => reply;
    const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
    await fillConnect(view);
    await submit(view);
    assert.equal(textOf(errorLine(view)), sentence, reply[1].error);
    assert.equal(notice(view), undefined, `${reply[1].error}: not the notice`);
    assert.doesNotMatch(textOf(view.tree), new RegExp(reply[1].error), "never the server's code");
  }
});

test("74, 77, 78: the same split; wrong PIN and locked stay the one red line", async () => {
  const cases = [
    [[401, { error: "invalid_credentials" }], "Check the number and PIN, or try again in 15 minutes."],
    [[429, { error: "too_many_attempts" }], "Too many tries. Wait a few minutes, then try again."],
    [[403, { error: "device_revoked" }], null],
    [[400, { error: "invalid_newPin" }], "Check the new PIN. It must be 6 digits and not the same as the old one."]
  ];
  for (const [reply, sentence] of cases) {
    routes["POST /v1/auth/login"] = () => reply;
    routes["POST /v1/auth/recover-owner-pin"] = () => reply;
    routes["POST /v1/auth/change-pin"] = () => reply;
    const sign = signIn().view;
    await fillSignIn(sign);
    await submit(sign);
    const forgot = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
    type(forgot, phoneInput(forgot), "0244123456");
    type(forgot, inputs(forgot).find((node) => node.props.autoCapitalize === "characters"), "K7MQ4XPD9TWE");
    type(forgot, pinInputs(forgot)[0], NEW_PIN);
    type(forgot, pinInputs(forgot)[1], NEW_PIN);
    await submit(forgot);
    const sentBack = [];
    const choose = choosePin({ onSignInAgain: (params) => sentBack.push(params) });
    type(choose, pinInputs(choose)[0], NEW_PIN);
    type(choose, pinInputs(choose)[1], NEW_PIN);
    await submit(choose);
    for (const view of [sign, forgot, choose]) assert.equal(notice(view), undefined);
    // Wiring 92: device_revoked raises the access-lost screen (drawn by PosApp), not a red line.
    if (reply[1].error === "device_revoked") {
      for (const view of [sign, forgot, choose]) assert.equal(errorLine(view), undefined, "device_revoked: no red line");
      assert.deepEqual(sentBack, [], "78 stays under the access-lost screen");
      continue;
    }
    assert.equal(textOf(errorLine(sign)), reply[1].error === "invalid_credentials" ? WRONG_74 : sentence, `74 ${reply[1].error}`);
    // REFUSED RECOVERY LINE (26 Dec 2026): 77 has its own words, the 15-minute advice is only for Sign in.
    assert.equal(textOf(errorLine(forgot)), reply[1].error === "invalid_credentials" ? "Check the number and recovery code." : sentence, `77 ${reply[1].error}`);
    // 78 cannot retry a temporary PIN that is refused: it hands the line to Sign in.
    if (reply[1].error === "invalid_credentials") assert.deepEqual(sentBack.map((params) => params.failure), [{ kind: "wrong" }], "78 goes back to Sign in");
    else assert.equal(textOf(errorLine(choose)), reply[1].error === "invalid_newPin" ? "Choose a different 6-digit PIN." : sentence, `78 ${reply[1].error}`);
  }
});

test("the generic red line offers support only when a support number is set", async () => {
  const { AuthFailureLine } = await loadJsx("tests/helpers/signInParts.jsx");
  const shared = [];
  const withNumber = render({ type: AuthFailureLine, props: { failure: { kind: "refused" }, id: "e", refused: "auth.refused.connect", supportNumber: "+233598368442", share: (args) => { shared.push(args); } } });
  const link = [...walk(withNumber.tree)].find((node) => node.props?.["data-support-link"] !== undefined);
  assert.equal(textOf(link), "Contact support");
  link.props.onClick();
  assert.equal(shared[0].phone, "+233598368442");
  assert.doesNotMatch(shared[0].text, new RegExp(`${PIN}|K7MQ`), "no PIN or code in the message");
  const without = render({ type: AuthFailureLine, props: { failure: { kind: "refused" }, id: "e", refused: "auth.refused.connect", supportNumber: "" } });
  assert.equal([...walk(without.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false);
  const wrong = render({ type: AuthFailureLine, props: { failure: { kind: "wrong" }, id: "e", refused: "auth.refused.connect", supportNumber: "+233598368442" } });
  assert.equal([...walk(wrong.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false, "support only with the generic line");
});

test("the account errors (alreadyRegistered, shopHasAccount) show Sign in, then Contact support, only when a support number is set", async () => {
  const { AuthFailureLine } = await loadJsx("src/pos/AuthForm.jsx");
  for (const kind of ["alreadyRegistered", "shopHasAccount"]) {
    const shared = [];
    const view = render({ type: AuthFailureLine, props: { failure: { kind }, id: "e", refused: "auth.refused.connect", onSignIn() {}, supportNumber: "+393451234567", share: (args) => { shared.push(args); } } });
    const marks = [...walk(view.tree)].map((node) => (node.props?.["data-sign-in-link"] !== undefined ? "signIn" : node.props?.["data-support-link"] !== undefined ? "support" : null)).filter(Boolean).filter((mark, at, all) => mark !== all[at - 1]);
    assert.deepEqual(marks, ["signIn", "support"], kind);
    const link = [...walk(view.tree)].find((node) => node.props?.["data-support-link"] !== undefined);
    assert.equal(textOf(link), "Contact support");
    link.props.onClick();
    assert.equal(shared[0].phone, "+393451234567");
    assert.equal(shared[0].anyCountry, true);
    const none = render({ type: AuthFailureLine, props: { failure: { kind }, id: "e", refused: "auth.refused.connect", onSignIn() {}, supportNumber: "" } });
    assert.equal([...walk(none.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false, kind + " without a number");
  }
});
