import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { formatPhoneForDisplay } from "../src/lib/phoneNumber.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { weightRole } from "./helpers/weights.js";

// Settings 47, signed in (decided 10 Dec 2026): the owner's name is the main text ("Signed in as Ama
// Mensah"), the phone number sits under it in the helper style (15px, #475569), in the shop country's
// local form through the shared formatter (formatPhoneForDisplay). The name in a session reply is
// kept with the account (the name typed for register-shop when the reply has none; the fixture copies
// carry none), and without any name the number is the main text.

const URL = "http://localhost:8080";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
let app;
let routes;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  routes = {};
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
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

// A sign-in on a phone that never registered: the shop is connected, then /auth/login answers.
async function signInFresh(reply) {
  const shopId = app.currentShopId();
  await app.rememberConnectedShops([shopId]);
  routes["POST /v1/auth/login"] = () => [200, { ...fixture("login").response, accessExpiresAt: Date.now() + 900_000, shopIds: [shopId], ...reply }];
  await app.login({ phone: "0244123456", pin: "482913", country: "GH", deviceName: "Test phone" });
  app.stopShopSync();
}

async function signedInBlock() {
  const view = render({ type: app.SettingsProfitTools, props: { shopName: "My shop", savedShopName: "", onShopNameChange() {}, onBack() {}, onNavigate() {} } });
  await settle(view);
  const main = [...walk(view.tree)].find((node) => node.props?.id === "settings-signed-in");
  const phone = [...walk(view.tree)].find((node) => node.props?.["data-settings-phone"] !== undefined);
  return { main: main && textOf(main), phone: phone ?? null };
}

test("formatPhoneForDisplay: the local form grouped like the country's example", () => {
  assert.equal(formatPhoneForDisplay("+233244123456", "GH"), "024 412 3456");
  assert.equal(formatPhoneForDisplay("0244123456", "GH"), "024 412 3456");
  assert.equal(formatPhoneForDisplay("+2348031234567", "NG"), "0803 123 4567");
  assert.equal(formatPhoneForDisplay(" 12 ", "GH"), "12", "a number that fails the rule is shown as saved");
  assert.equal(formatPhoneForDisplay(undefined, "GH"), "");
});

test("47 after Connect my shop: the owner's name is the main text, the number small and grey under it", async () => {
  await connectOwner("Ama Mensah");
  const { main, phone } = await signedInBlock();
  assert.equal(main, "Signed in as Ama Mensah");
  assert.ok(phone, "the phone line is there");
  assert.equal(textOf(phone), "024 412 3456");
  const classes = new Set(String(phone.props.className).split(/\s+/));
  // Helper lines are 13px (wide_v2, 23 Dec 2026).
  for (const name of ["text-helper", "text-[#475569]"]) assert.ok(classes.has(name), `helper style: ${name}`);
  assert.equal(weightRole(phone), "body", "helper style: the body weight");
});

test("47 after a sign-in whose reply carries a name: that name is kept and shown", async () => {
  await signInFresh({ name: "Kofi Boateng" });
  assert.equal(app.getAuthState().name, "Kofi Boateng");
  const { main, phone } = await signedInBlock();
  assert.equal(main, "Signed in as Kofi Boateng");
  assert.equal(textOf(phone), "024 412 3456");
});

test("47 after a sign-in with no name anywhere (an older server's reply): the formatted number is the main text, no second line", async () => {
  // The contract's login reply carries a name since 4 Dec 2026; an older server's reply has none.
  await signInFresh({ name: undefined });
  const { main, phone } = await signedInBlock();
  assert.equal(main, "Signed in as 024 412 3456");
  assert.equal(phone, null);
});

test("the kept name survives a sign-in again with the same phone", async () => {
  await connectOwner("Ama Mensah");
  await signInFresh({});
  assert.equal(app.getAuthState().name, "Ama Mensah");
});

test("the reply's name is kept from login, replaced on refresh, and kept through sign-out", async () => {
  await signInFresh({ role: "salesperson", name: "kofi boateng" });
  assert.equal(app.getAuthState().name, "kofi boateng");
  assert.equal((await signedInBlock()).main, "Signed in as Kofi Boateng · Salesperson");

  const refreshed = (extra) => () => [200, { ...fixture("refresh").response, accessExpiresAt: Date.now() + 900_000, shopIds: [app.currentShopId()], role: "salesperson", ...extra }];
  routes["POST /v1/auth/refresh"] = refreshed({ name: "Esi Owusu" });
  await app.refresh();
  app.stopShopSync();
  assert.equal(app.getAuthState().name, "Esi Owusu");
  assert.equal((await signedInBlock()).main, "Signed in as Esi Owusu · Salesperson");

  routes["POST /v1/auth/logout"] = () => [204, undefined];
  await app.logout();
  app.resetAuthMemory();
  app.setAuthFetch(async () => { throw new TypeError("offline"); });
  assert.equal((await app.appDb.meta.get("auth")).name, "Esi Owusu");
});

test("the owner who may only look reads his name and his own role word, never a phone number", async () => {
  await signInFresh({ role: "viewer", name: "kojo boateng" });
  const named = await signedInBlock();
  assert.equal(named.main, "Signed in as Kojo Boateng · Owner (view only)");
  assert.equal(named.phone, null);
  await signInFresh({ role: "viewer", name: "" });
  assert.equal((await signedInBlock()).main, "Owner (view only)");
});

test("an empty name in a reply replaces the kept one: the salesperson reads the role alone", async () => {
  await signInFresh({ role: "salesperson", name: "Kofi Boateng" });
  await signInFresh({ role: "salesperson", name: "" });
  assert.equal(app.getAuthState().name, "");
  assert.equal((await signedInBlock()).main, "Signed in · Salesperson");
});
