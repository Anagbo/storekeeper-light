import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 22 "Signed-in confirmation": after a real sign-in (74, 78) Home says who signed in for about three
// seconds. The real browser part (placement, no jump, note 91) is signInConfirmationEdge.test.js.

const URL = "http://localhost:8080";
const PIN = "482913";
const NEW_PIN = "905172";
const fixture = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));

let app;
let routes;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));

const session = (extra = {}) => ({ ...fixture.response, accessExpiresAt: Date.now() + 15 * 60_000, refreshExpiresAt: Date.now() + 30 * 86_400_000, shopIds: [app.currentShopId()], ...extra });

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signedInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.dropJustSignedIn();
  routes = { "POST /v1/auth/logout": () => [204, undefined] };
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
  app.setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length).split("?")[0];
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
  app.dropTemporaryPin();
  for (const name of consoleMethods) console[name] = realConsole[name];
  for (const line of logged) assert.doesNotMatch(line, new RegExp(`${PIN}|${NEW_PIN}|Signed in|Ama Mensah`, "i"), line);
});

const inputs = (view) => [...walk(view.tree)].filter((node) => node.type === "input");
const pinInputs = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const submit = async (view) => {
  await [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  view.rerender();
};

async function signIn() {
  const view = render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
  type(view, inputs(view).find((node) => node.props.type === "tel"), "024 412 3456");
  type(view, pinInputs(view)[0], PIN);
  await submit(view);
}

async function choosePin() {
  app.holdTemporaryPin(PIN);
  const view = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onSignedIn() {}, onSignInAgain() {} } });
  flushEffects(view, { tracked: true });
  const [fresh, again] = pinInputs(view);
  type(view, fresh, NEW_PIN);
  type(view, again, NEW_PIN);
  await submit(view);
}

// Home's use of the line, drawn alone.
function openHome() {
  function Line() { return app.useSignedInLine(false); }
  const view = render({ type: Line, props: {} });
  const draw = () => { view.rerender(); flushEffects(view, { tracked: true }); view.rerender(); };
  draw();
  const region = () => [...walk(view.tree)].find((node) => node.props?.["data-signed-in-line"] !== undefined);
  return { view, draw, region, text: () => (region() ? textOf(region()) : null) };
}

for (const role of ["owner", "salesperson"]) {
  test(`74: after a sign-in Home says who signed in (${role}), announced politely`, async () => {
    routes["POST /v1/auth/login"] = () => [200, session({ role, name: "ama mensah" })];
    await signIn();
    const home = openHome();
    assert.equal(home.text(), "Signed in as Ama Mensah.");
    assert.equal(home.region().props.role, "status");
    assert.equal(home.region().props["aria-live"], "polite");
  });
}

test("78: choosing your own PIN signs the person in, and Home says so", async () => {
  routes["POST /v1/auth/change-pin"] = () => [200, session({ role: "salesperson" })];
  await choosePin();
  assert.equal(openHome().text(), "Signed in as Ama Mensah.");
});

test("with no name the line is “Signed in.”", async () => {
  routes["POST /v1/auth/login"] = () => [200, session({ name: "" })];
  await signIn();
  assert.equal(openHome().text(), "Signed in.");
});

test("it goes after about three seconds, and a later visit to Home does not say it again", async () => {
  routes["POST /v1/auth/login"] = () => [200, session()];
  await signIn();
  mock.timers.enable({ apis: ["setTimeout"] });
  const home = openHome();
  assert.equal(app.SIGNED_IN_MS, 3000);
  assert.equal(app.justSignedIn(), false, "cleared once shown");
  mock.timers.tick(2999);
  home.draw();
  assert.equal(home.text(), "Signed in as Ama Mensah.");
  mock.timers.tick(1);
  home.draw();
  assert.equal(home.text(), null);
  assert.equal(openHome().text(), null);
});

test("not after a restart or refresh, a token renewal or a shop switch", async () => {
  routes["POST /v1/auth/login"] = () => [200, session()];
  await app.login({ phone: "0244123456", pin: PIN });
  // A restart: the kept session is read back; nobody signed in just now.
  app.resetAuthMemory();
  await app.loadAuth();
  assert.equal(app.getAuthState().state, "signedIn");
  assert.equal(openHome().text(), null);
  routes["POST /v1/auth/refresh"] = () => [200, session()];
  await app.refresh();
  assert.equal(openHome().text(), null);
  const other = await app.createShop("Second shop");
  await app.switchShop(other.id);
  assert.equal(openHome().text(), null);
});

for (const [why, status, error] of [["wrong PIN", 401, "invalid_credentials"], ["removed from the shop", 403, "removed_from_shop"], ["temporary PIN", 403, "pin_change_required"]]) {
  test(`74: not after a sign-in that did not happen (${why})`, async () => {
    routes["POST /v1/auth/login"] = () => [status, { error }];
    await signIn();
    assert.equal(app.justSignedIn(), false);
    assert.equal(openHome().text(), null);
  });
}

test("74 and 78: not when this phone belongs to someone else (A6)", async () => {
  await app.setShopIdentity({ shopId: app.currentShopId(), localOwnerActorId: "8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41" });
  await app.recordCashSale({ amountPesewas: 1200 });
  routes["POST /v1/auth/login"] = () => [200, session()];
  routes["POST /v1/auth/change-pin"] = () => [200, session()];
  await signIn();
  assert.equal(app.justSignedIn(), false);
  await choosePin();
  assert.equal(app.justSignedIn(), false);
  assert.equal(openHome().text(), null);
});

test("nothing about the confirmation is stored on the phone", async () => {
  routes["POST /v1/auth/login"] = () => [200, session()];
  await signIn();
  openHome();
  let stored = "";
  for (const name of await Dexie.getDatabaseNames()) {
    const database = await new Dexie(name).open();
    for (const table of database.tables) stored += JSON.stringify(await table.toArray());
    database.close();
  }
  assert.match(stored, /Ama Mensah/, "the session itself is read");
  assert.doesNotMatch(stored, /justSignedIn|signedInLine|Signed in/i);
});
