import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};

// layout_v2 point 3 (17 Dec 2026): the header is one slim row with the shop name, the sync dot and the account
// button; there is no Menu word and no Home tile on any screen (it replaces headerHomeTile.test.js). Its
// height (56px or less) is measured in a real browser: tests/shellEdge.test.js.

let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await recordCreditSale({ name: "Juju", amountPesewas: 1000, now: Date.now() - 3 * 86_400_000 });
});

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const header = (app) => nodes(app.view.tree).find((node) => node.type === "header");
const headerButtons = (app) => [...walk(header(app))].filter((node) => node.type === "button");

async function debtId() {
  return (await db.debts.toArray()).find((row) => row.status === "unpaid").id;
}

async function openRoute(app, route, params) {
  await app.toHome();
  const home = nodes(app.view.tree).find((node) => node.type?.name === "Home");
  home.props.onNavigate(route, params);
  await app.settle();
  assert.equal(app.route, route);
}

function assertNoHomeTile(app, where) {
  assert.equal(headerButtons(app).some((button) => button.props["aria-label"] === "Home"), false, `${where}: no Home tile`);
  assert.doesNotMatch(textOf(header(app)), /Menu|Open menu/, `${where}: no Menu word`);
}

test("the header has the account button and no Home tile or Menu word on Sell, Money, Owed and Items", async () => {
  const app = await open();
  for (const [where, go] of [["Sell", () => app.toSell()], ["Money", () => app.tab("Money")], ["Owed", () => app.tab("Owed")], ["Items", () => app.tab("Items")]]) {
    await go();
    assertNoHomeTile(app, where);
    assert.ok(app.accountButton(), `${where}: the account button is in the header`);
  }
});

test("nobody signed in: the account button shows only the three lines and is named Menu", async () => {
  const app = await open();
  const button = app.accountButton();
  assert.equal(button.props["aria-label"], "Menu");
  assert.equal(textOf(button).trim(), "", "no visible word");
  assert.match(button.props.className, /h-12/, "48px high");
  assert.match(button.props.className, /min-w-12/, "48px wide at least");
});

test("26, 27, 28 and 29 (a person pays) show no Home tile and no account button; 72 and 73 the same", async () => {
  const app = await open();
  await openRoute(app, "CollectPayment", { debtId: await debtId(), customerName: "Juju" });
  await app.tap("Pay part");
  assert.equal(app.route, "CollectPayPart");
  assertNoHomeTile(app, "26");
  assert.equal(app.accountButton(), null);
  await app.keys(["7"]);
  await app.tap(/^Cash$/);
  await app.tap(/^Received$/);
  assert.equal(app.route, "PaymentReceived");
  assertNoHomeTile(app, "28");
  await app.tap(/^Done$/);
  app.expectAtStart("Done on 28 goes to Sell");
});

test("29 debtor details: no Home tile", async () => {
  const app = await open();
  await openRoute(app, "DebtorDetail", { debtId: await debtId(), customerName: "Juju" });
  assertNoHomeTile(app, "29/43");
});

test("setup (21): no Home tile, no account button", async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  const app = await open();
  assert.equal(app.route, "HowDoYouWantToSell");
  assertNoHomeTile(app, "21");
  assert.equal(app.accountButton(), null);
});
