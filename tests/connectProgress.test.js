import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createFakeServer } from "./helpers/fakeServer.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 75 CONNECT PROGRESS (owner, 13 Dec 2026, ITEM 15): while Connect my shop waits for the server,
// 75 shows the same progress as 93: the status line “Connecting your shop…” above the button (its
// reason) and the spinner in the button. A second tap sends nothing, Back is held. On success the PINs
// are cleared and 76 opens; on a refusal or no connection the progress goes, the error line shows and
// every typed value (the PINs too) is kept. No helper line about records being sent.

const URL = "http://localhost:8080";
const PIN = "482913";
const CODE = "K7MQ-4XPD-9TWE";
const PROGRESS = "Connecting your shop…";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let app;
let calls;
let server;
let registerAnswer;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));

function registerReply(shopIds) {
  return { ...fixture("register-shop").response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds, recoveryCode: CODE };
}

function stubFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, body });
    let status = 404;
    let reply = { error: "not_found" };
    if (path === "/v1/auth/register-shop") [status, reply] = await registerAnswer();
    else if (path === "/v1/sync/push") [status, reply] = [200, await server.send(body)];
    else if (path === "/v1/sync/pull") {
      const query = Object.fromEntries(new globalThis.URL(url).searchParams);
      [status, reply] = [200, await server.fetchPage({ shopId: query.shopId, since: Number(query.since), limit: Number(query.limit) })];
    }
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(reply) };
  };
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.resetBrowserBack();
  calls = [];
  server = createFakeServer();
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(stubFetch());
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture("login").response.userId });
});

afterEach(() => {
  app.stopShopSync();
  app.dropRecoveryCode();
  for (const name of consoleMethods) console[name] = realConsole[name];
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|K7MQ`), line);
});

const inputs = (view) => [...walk(view.tree)].filter((node) => node.type === "input");
const pinInputs = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const nameInput = (view) => inputs(view).find((node) => node.props.autoCapitalize === "words");
const phoneInput = (view) => inputs(view).find((node) => node.props.type === "tel");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const button = (view) => [...walk(view.tree)].find((node) => node.type === "button" && node.props.type === "submit");
const form = (view) => [...walk(view.tree)].find((node) => node.type === "form");
const reason = (view) => [...walk(view.tree)].find((node) => node.type === "p" && node.props?.id === "connect-reason");
const spinner = (view) => [...walk(view.tree)].some((node) => node.type?.displayName === "LoaderCircle" || /LoaderCircle|loader-circle/i.test(node.type?.displayName ?? node.type?.name ?? ""));
const backButton = (view) => [...walk(view.tree)].find((node) => node.type === "button" && node.props.type !== "submit" && /^Back$/.test(node.props["aria-label"] ?? textOf(node)));
const registerCalls = () => calls.filter((call) => call.path === "/v1/auth/register-shop").length;
const errorLine = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-error"] !== undefined);
const notice = (view) => [...walk(view.tree)].find((node) => node.props?.["data-auth-notice"] !== undefined);

function openConnect() {
  const seen = { back: 0, navigated: [] };
  const view = render({ type: app.ConnectShop, props: { onBack: () => { seen.back += 1; }, onNavigate: (route, params) => seen.navigated.push([route, params]) } });
  type(view, nameInput(view), "Ama Mensah");
  type(view, phoneInput(view), "024 412 3456");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  return { view, seen };
}

function assertProgress(view, label) {
  assert.ok(reason(view), `${label}: the status line shows`);
  assert.equal(textOf(reason(view)), PROGRESS, `${label}: the 93 wording`);
  assert.equal(reason(view).props.role, "status");
  assert.equal(button(view).props.disabled, true, `${label}: the button is off`);
  assert.equal(button(view).props["aria-describedby"], "connect-reason", `${label}: the line is the button's reason`);
  assert.ok(spinner(view), `${label}: the spinner is in the button`);
}

function assertNoProgress(view, label) {
  assert.equal(reason(view), undefined, `${label}: no status line`);
  assert.equal(spinner(view), false, `${label}: no spinner`);
  assert.equal(button(view).props["aria-describedby"], undefined);
}

// Keep re-rendering (and running effects) while the request is under way.
async function keepRendering(view, until) {
  for (let index = 0; index < 2000 && !until(); index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await wait(5);
  }
  view.rerender();
}

test("a 3-second server: the progress shows within 100 ms and stays until the answer; one request; Back held; success clears the PINs and opens 76", { timeout: 30_000 }, async () => {
  const shopId = app.currentShopId();
  server.registerShop(shopId);
  let answered = false;
  registerAnswer = async () => { await wait(3000); answered = true; return [201, registerReply([shopId])]; };
  const { view, seen } = openConnect();
  assertNoProgress(view, "before the tap");
  assert.equal(button(view).props.disabled, false);
  assert.doesNotMatch(textOf(view.tree), /Selling keeps working while your records are sent\./);

  const started = Date.now();
  const running = form(view).props.onSubmit({ preventDefault() {} });
  view.rerender();
  flushEffects(view, { tracked: true });
  assert.ok(Date.now() - started < 100, "within 100 ms of the tap");
  assertProgress(view, "just after the tap");

  // A second tap and Back while it runs.
  await form(view).props.onSubmit({ preventDefault() {} });
  backButton(view).props.onClick();
  assert.equal(seen.back, 0, "the Back button is held");
  assert.ok(globalThis.__posBrowserBack.handlers.length > 0, "the phone's back is caught while it runs");

  await wait(1500);
  view.rerender();
  assert.equal(answered, false);
  assertProgress(view, "halfway");
  assert.doesNotMatch(textOf(view.tree), /Selling keeps working while your records are sent\./, "no 93 helper line on 75");

  await running;
  view.rerender();
  flushEffects(view, { tracked: true });
  assert.ok(Date.now() - started >= 2900, "it waited for the answer");
  assert.equal(registerCalls(), 1, "a second tap sent no second request");
  assert.deepEqual(seen.navigated, [["RecoveryCode", undefined]], "76 opens");
  assert.deepEqual(pinInputs(view).map((input) => input.props.value), ["", ""], "the PINs are cleared");
  assertNoProgress(view, "after success");
  assert.equal(globalThis.__posBrowserBack.handlers.length, 0, "Back is released");
  assert.equal(app.heldRecoveryCode(), CODE);
});

test("a refusal after a wait: the progress goes, the red line shows, every typed value is kept and the form works again", { timeout: 30_000 }, async () => {
  registerAnswer = async () => { await wait(300); return [409, { error: "registration_failed" }]; };
  const { view, seen } = openConnect();
  const running = form(view).props.onSubmit({ preventDefault() {} });
  view.rerender();
  assertProgress(view, "refusal: waiting");
  await running;
  await keepRendering(view, () => !reason(view));
  assertNoProgress(view, "refusal");
  assert.equal(textOf(errorLine(view)), "This number already has a StoreKeeper account. Use Sign in.");
  assert.equal(nameInput(view).props.value, "Ama Mensah");
  assert.match(phoneInput(view).props.value, /24\s?412\s?3456/);
  assert.deepEqual(pinInputs(view).map((input) => input.props.value), [PIN, PIN], "the PINs are kept, as today");
  assert.equal(button(view).props.disabled, false, "usable again");
  backButton(view).props.onClick();
  assert.equal(seen.back, 1, "Back works again");
  assert.deepEqual(seen.navigated, []);
});

test("no connection after a wait: the progress goes, the amber notice shows, the values are kept and a second try sends again", { timeout: 30_000 }, async () => {
  const { view } = openConnect();
  app.setAuthFetch(async (url) => {
    calls.push({ path: url.slice(URL.length).split("?")[0] });
    await wait(300);
    throw new TypeError("Failed to fetch");
  });
  const running = form(view).props.onSubmit({ preventDefault() {} });
  view.rerender();
  assertProgress(view, "offline: waiting");
  await running;
  await keepRendering(view, () => !reason(view));
  assertNoProgress(view, "offline");
  assert.notEqual(notice(view)?.props["data-amber-notice"], undefined, "Could not reach the server…");
  assert.deepEqual(pinInputs(view).map((input) => input.props.value), [PIN, PIN]);
  assert.equal(nameInput(view).props.value, "Ama Mensah");
  assert.equal(button(view).props.disabled, false);
  const before = registerCalls();
  await form(view).props.onSubmit({ preventDefault() {} });
  assert.equal(registerCalls(), before + 1, "the ref is released: a new try is sent");
});
