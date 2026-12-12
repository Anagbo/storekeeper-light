import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.server_busy (12 Dec 2026, backend B3): 503 busy (tests/fixtures/contract/auth/errors/busy.json)
// on register, login, change PIN, recover, reconnect and add a salesperson is the amber notice
// “StoreKeeper is busy. Try again in a moment.” The typed number and PIN stay, it is not a wrong try
// (no red line) and nothing is logged. Reset a salesperson's PIN has no screen yet (src/sync/auth.js only).

const URL = "http://localhost:8080";
const PIN = "482913";
const LINE = "StoreKeeper is busy. Try again in a moment.";
const busy = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/errors/busy.json", import.meta.url), "utf8"));
const login = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
let app;
let calls;
let logged;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/serverBusyEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  calls = [];
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
    calls.push(`${init.method} ${path}`);
    // The fixture's own status, headers and body for every call that hashes a PIN.
    if (path === "/v1/auth/refresh") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ...login.response, accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, role: "owner", userId: "me", shopIds: [app.currentShopId()] }) };
    }
    if (path.startsWith("/v1/auth/") || init.method === "POST" && path.endsWith("/staff")) {
      return { ok: false, status: busy.status, headers: { get: (name) => busy.responseHeaders[name] ?? null }, text: async () => JSON.stringify(busy.response) };
    }
    return { ok: false, status: 404, text: async () => JSON.stringify({ error: "not_found" }) };
  });
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: login.response.userId });
});

afterEach(() => {
  app.stopShopSync();
  for (const name of consoleMethods) console[name] = realConsole[name];
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|K7MQ`), "a PIN or a code is never logged");
});

async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

const nodes = (view) => [...walk(view.tree)];
const inputs = (view) => nodes(view).filter((node) => node.type === "input");
const pinInputs = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const phoneInput = (view) => inputs(view).find((node) => node.props.type === "tel");
const nameInput = (view) => inputs(view).find((node) => node.props.autoCapitalize === "words");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const notices = (view) => nodes(view).filter((node) => node.props?.["data-auth-notice"] !== undefined);
async function submit(view) {
  await nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settle(view);
}

// The amber notice with the busy line, no red line, no support link, and what was typed is still there.
function assertBusy(view, { typedPins }) {
  const found = notices(view);
  assert.equal(found.length, 1, "one amber notice");
  assert.equal(textOf(found[0]), LINE);
  assert.equal(nodes(view).some((node) => node.props?.["data-auth-error"] !== undefined || node.props?.["data-support-link"] !== undefined), false, "not a refusal and not a wrong try");
  assert.equal(nodes(view).some((node) => node.props?.["data-auth-failure"] === "wrong"), false);
  typedPins.forEach((pin, index) => assert.equal(pinInputs(view)[index].props.value, pin, "the PIN stays"));
}

test("74 Sign in: 503 busy shows the amber notice, the number and PIN stay", async () => {
  const view = render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
  type(view, phoneInput(view), "024 412 3456");
  type(view, pinInputs(view)[0], PIN);
  await submit(view);
  assert.ok(calls.includes("POST /v1/auth/login"));
  assertBusy(view, { typedPins: [PIN] });
  assert.notEqual(phoneInput(view).props.value, "", "the number stays");
});

test("75 Connect my shop: 503 busy shows the amber notice, the PIN stays", async () => {
  const view = render({ type: app.ConnectShop, props: { onBack() {}, onNavigate() {} } });
  type(view, nameInput(view), "Ama");
  type(view, phoneInput(view), "0244123456");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await submit(view);
  assert.ok(calls.includes("POST /v1/auth/register-shop"));
  assertBusy(view, { typedPins: [PIN, PIN] });
});

test("77 Forgot your PIN: 503 busy shows the amber notice, the PIN stays", async () => {
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  type(view, phoneInput(view), "0244123456");
  type(view, inputs(view).find((node) => node.props.autoCapitalize === "characters"), "K7MQ4XPD9TWE");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await submit(view);
  assert.ok(calls.includes("POST /v1/auth/recover-owner-pin"));
  assertBusy(view, { typedPins: [PIN, PIN] });
  app.dropRecoveryCode();
});

test("78 Choose your own PIN: 503 busy shows the amber notice, the PIN stays", async () => {
  app.holdTemporaryPin("905172");
  const view = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {} } });
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await submit(view);
  assert.ok(calls.includes("POST /v1/auth/change-pin"));
  assertBusy(view, { typedPins: [PIN, PIN] });
  app.dropTemporaryPin();
});

test("93 Connect my shop again: 503 busy shows the amber notice, the PIN stays", async () => {
  const shop = { id: app.currentShopId(), name: "Market", country: "GH" };
  const owner = { userId: login.response.userId, role: "owner", phone: "+233244123456", shopIds: [shop.id], name: "Ama" };
  await app.rememberOwner(shop, owner);
  await app.rememberShopAccounts([shop.id], owner);
  const view = render({ type: app.ReconnectShop, props: { owner: { shopName: "Market", country: "GH", ownerPhone: "+233244123456" }, onBack() {}, onReconnected() {} } });
  type(view, nameInput(view), "Ama");
  type(view, pinInputs(view)[0], PIN);
  type(view, pinInputs(view)[1], PIN);
  await submit(view);
  assert.ok(calls.includes("POST /v1/auth/register-shop"));
  assertBusy(view, { typedPins: [PIN, PIN] });
});

test("84 Add a salesperson: 503 busy shows the busy line, the name, number and temporary PIN stay", async () => {
  const shopId = app.currentShopId();
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role: "owner", shopIds: [shopId], phone: "+233244123456" });
  await app.rememberShopAccounts([shopId], { userId: "me", role: "owner" }, { replace: true });
  await app.loadAuth();
  const view = render({ type: app.AddSalesperson, props: { onBack() {}, onReturnTo() {} } });
  type(view, inputs(view).find((node) => node.props.type !== "tel" && node.props.inputMode !== "numeric"), "Kofi");
  type(view, phoneInput(view), "0208765432");
  type(view, pinInputs(view)[0], PIN);
  await submit(view);
  assert.ok(calls.some((call) => call.startsWith("POST ") && call.endsWith("/staff")), calls.join(", "));
  const line = nodes(view).filter((node) => node.props?.role === "alert" && textOf(node) === LINE);
  assert.ok(line.length >= 1, "the busy line");
  assert.equal(nodes(view).some((node) => node.props?.id === "staff-add-failed"), false, "not the failed line");
  assert.equal(pinInputs(view)[0].props.value, PIN);
  assert.equal(phoneInput(view).props.value.replace(/\D/g, ""), "0208765432");
});
