import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

// The navigation helpers of the app harness do today what the raw taps did (tests/helpers/posAppHarness.js):
// toSell, toHome, openMenu, menuRow, tab, expectAtStart, expectAtHome. When the shell changes, these
// change and this test says what each means then.

globalThis.HTMLElement ??= class {};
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
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

test("toSell ends on 20 in a shop with items, and does nothing when already there", async () => {
  await createProduct({ name: "Bread", pricePesewas: 500 });
  const app = await open();
  await app.toSell();
  assert.equal(app.route, "SellWithItems");
  const history = app.state.history.length;
  await app.toSell();
  assert.equal(app.route, "SellWithItems");
  assert.equal(app.state.history.length, history, "no second Sell was pushed");
});

test("toSell ends on 15 in an empty shop, and does nothing when already there", async () => {
  const app = await open();
  await app.toSell();
  assert.equal(app.route, "Sell");
  const history = app.state.history.length;
  await app.toSell();
  assert.equal(app.route, "Sell");
  assert.equal(app.state.history.length, history, "no second Sell was pushed");
});

test("sellByAmount ends on the keypad (15) through toSell", async () => {
  await createProduct({ name: "Bread", pricePesewas: 500 });
  const app = await open();
  await app.sellByAmount();
  assert.equal(app.route, "Sell");
});

test("openMenu opens the drawer", async () => {
  const app = await open();
  assert.equal(app.drawer(), null);
  await app.openMenu();
  assert.ok(app.drawer(), "the Menu drawer is open");
});

test("menuRow('Settings') ends on 47", async () => {
  const app = await open();
  await app.menuRow("Settings");
  assert.equal(app.route, "SettingsProfitTools");
});

test("tab('Owed') ends on 32 and tab('Sell') leaves Home", async () => {
  const app = await open();
  await app.tab("Owed");
  assert.equal(app.route, "PeopleWhoOweYou");
  await app.tab("Sell");
  assert.notEqual(app.route, "PeopleWhoOweYou");
});

test("toHome is the Home slot's root; expectAtStart is Sell; they differ now (layout_v2)", async () => {
  const app = await open();
  app.expectAtStart();
  assert.throws(() => app.expectAtHome(), /Home|Sell/);
  await app.menuRow("Settings");
  assert.throws(() => app.expectAtHome(), /Home/);
  assert.throws(() => app.expectAtStart(), /start screen/);
  await app.toHome();
  assert.equal(app.route, "Home");
  app.expectAtHome();
  assert.throws(() => app.expectAtStart(), /start screen/);
  await app.toSell();
  app.expectAtStart();
});

// V2-3b (layout_v2 point 10): Home and Money are two slots now.
test("tab('Money') and menuRow('My money') open My money 33 (the Money slot); tab('Home') and menuRow('Home') the Home slot", async () => {
  const app = await open();
  const marked = () => [...walk(app.tabBar())].find((node) => node.type === "button" && node.props["aria-current"] === "page")?.props["data-tab"];
  await app.tab("Money");
  assert.equal(app.route, "MyMoney");
  assert.equal(marked(), "MyMoney");
  await app.menuRow("Home");
  app.expectAtHome();
  assert.equal(marked(), "Home");
  await app.menuRow("My money");
  assert.equal(app.route, "MyMoney");
  await app.tab("Home");
  app.expectAtHome();
});
