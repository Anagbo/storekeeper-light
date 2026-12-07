import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// B2: Forgot your PIN (77) and Choose your own PIN (78) answer the three access reasons as Sign in (74)
// does: screen 92 and the hold on the unsent records, no line on the form, nothing deleted or logged.

const SELLER = "sp-1";
const PHONE = "020 876 5432";
const OLD_PIN = "860241";
const NEW_PIN = "573914";
const CODE = "ABCD-EFGH-JKMN";
const REASONS = [
  ["removed_from_shop", {}],
  ["moved_shop", { toShopId: "0193a8c0-0000-7000-8000-0000000000b2", toShopName: "Kumasi Branch" }],
  ["device_revoked", {}]
];

let app;
let shopId;
let answer;
let paths;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/accessLostEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  app.resetAccessLostMemory();
  app.dropTemporaryPin();
  paths = [];
  app.setAuthFetch(async (url) => {
    paths.push(new globalThis.URL(url).pathname);
    const [status, body] = answer;
    return { ok: status < 300, status, text: async () => JSON.stringify(body) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
  shopId = app.currentShopId();
  await app.saveShopName("Accra Shop");
  await app.rememberShopAccounts([shopId], { userId: SELLER, role: "salesperson" }, { replace: true });
  await app.recordCashSale({ amountPesewas: 1500 });
  await app.recordCashSale({ amountPesewas: 700 });
});

const nodes = (view) => [...walk(view.tree)];
const byData = (view, name) => nodes(view).find((node) => node.props?.[name] !== undefined);
const secretInputs = (view) => nodes(view).filter((node) => node.type === "input" && node.props.type !== "tel");

async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

function type(view, find, value) {
  find().props.onChange({ target: { value } });
  view.rerender();
}

// Each screen filled with values the app accepts; `left` collects any navigation away from the screen.
const screens = {
  74(left) {
    const view = render({ type: app.SignIn, props: { onSignedIn: () => left.push("signedIn"), onNavigate: (name) => left.push(name) } });
    type(view, () => nodes(view).find((node) => node.type === "input" && node.props.type === "tel"), PHONE);
    type(view, () => secretInputs(view)[0], OLD_PIN);
    return view;
  },
  77(left) {
    const view = render({ type: app.ForgotPin, props: { onNavigate: (name) => left.push(name) } });
    type(view, () => nodes(view).find((node) => node.type === "input" && node.props.type === "tel"), PHONE);
    type(view, () => secretInputs(view)[0], CODE);
    type(view, () => secretInputs(view)[1], NEW_PIN);
    type(view, () => secretInputs(view)[2], NEW_PIN);
    return view;
  },
  78(left) {
    app.holdTemporaryPin(OLD_PIN);
    const view = render({ type: app.ChoosePin, props: { params: { phone: PHONE }, onSignedIn: () => left.push("signedIn"), onSignInAgain: () => left.push("signInAgain") } });
    flushEffects(view, { tracked: true });
    type(view, () => secretInputs(view)[0], NEW_PIN);
    type(view, () => secretInputs(view)[1], NEW_PIN);
    return view;
  }
};
const endpoints = { 74: "/v1/auth/login", 77: "/v1/auth/recover-owner-pin", 78: "/v1/auth/change-pin" };

const unsent = async () => ({
  sales: await app.countUnsentSales(app.currentShopDatabase()),
  outbox: await app.currentShopDatabase().outbox.toArray(),
  stored: await app.currentShopDatabase().transactions.toArray()
});

async function refused(screen) {
  const left = [];
  const view = screens[screen](left);
  const logged = [];
  const real = {};
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    real[method] = console[method];
    console[method] = (...args) => logged.push(args);
  }
  try {
    await nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await settle(view);
  } finally {
    Object.assign(console, real);
  }
  return { view, left, logged };
}

// What the person gets: the access-lost state (screen 92 draws it) and the hold, without their times.
async function outcome(view) {
  const { at: _at, ...lost } = app.getAccessLost() ?? {};
  const { at: _heldAt, ...held } = (await app.heldShop(shopId)) ?? {};
  return { lost, held, texts: app.accessLostTexts(lost, 2), line: byData(view, "data-auth-error") };
}

async function forgetRefusal() {
  await app.clearAccessLost();
  await app.appDb.shops.update(shopId, { held: undefined });
}

for (const [reason, extra] of REASONS) {
  test(`${reason}: 77 and 78 show what 74 shows, keep the unsent records and log nothing`, async () => {
    answer = [403, { error: reason, message: "server text", ...extra }];
    const before = await unsent();
    assert.equal(before.sales, 2);

    const signIn = await refused(74);
    const expected = await outcome(signIn.view);
    assert.equal(expected.lost.reason, reason);
    assert.equal(expected.held.userId, SELLER);
    assert.equal(expected.line, undefined);

    for (const screen of [77, 78]) {
      await forgetRefusal();
      paths = [];
      const { view, left, logged } = await refused(screen);
      assert.deepEqual(paths, [endpoints[screen]], `${screen}: one request`);
      assert.deepEqual(await outcome(view), expected, `${screen}: as 74`);
      assert.deepEqual(left, [], `${screen}: stays under 92`);
      assert.deepEqual(secretInputs(view).map((node) => node.props.value).filter(Boolean), [], `${screen}: fields emptied`);
      assert.deepEqual(logged, [], `${screen}: nothing logged`);
      assert.deepEqual(await unsent(), before, `${screen}: unsent records untouched`);
      const kept = JSON.stringify([await app.appDb.meta.toArray(), await app.appDb.shops.toArray(), await app.appDb.settings.toArray()]);
      for (const secret of [OLD_PIN, NEW_PIN, CODE]) assert.ok(!kept.includes(secret), `${screen}: no PIN or code stored`);
    }
    // 78: the server saved nothing, so the temporary PIN is still the one to change.
    assert.equal(app.heldTemporaryPin(), OLD_PIN);
  });
}
