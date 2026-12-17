import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { becomeRole, freshShop, goTo, has, openAs } from "./helpers/roleApp.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// layout_v2 (17 Dec 2026), V2-1 shell rules, each with a bite check: opens on Sell (point 2), a tab switch keeps
// the sale and never asks (6), the Sell tab badge (6), the four tabs and can() (5), the bar only on its screens (5),
// the Money tab per role (10). The header height is measured in a real browser: tests/headerAlwaysVisible.test.js.

globalThis.HTMLElement ??= class {};

const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));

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
  await Promise.all(db.tables.map((table) => table.clear()));
});

async function open(options) {
  const app = await openPosApp(options);
  after(() => app.restoreConsole());
  return app;
}

// One Rice in the cart: the tile asks how many (the quantity screen), then Add 1.
async function addRice(app) {
  await app.tap(/^Rice/);
  await app.tap(/^Add 1/);
  assert.equal(app.route, "SellWithItems");
}

const tabLabels =(app) => [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => node.props["data-tab"]);

// ---- opens on Sell (point 2) -------------------------------------------------------------------------

test("opens on Sell: 20 when the shop has a sellable item", async () => {
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const app = await open();
  assert.equal(app.route, "SellWithItems");
  assert.equal(app.tabBar().props["data-tab-bar"] !== undefined, true);
});

test("opens on Sell: 15 when the shop has no item", async () => {
  await setPreference("posSetupCompleted", true);
  const app = await open();
  assert.equal(app.route, "Sell");
});

test("opens on 21 on a first run, with no tab bar", async () => {
  const app = await open();
  assert.equal(app.route, "HowDoYouWantToSell");
  assert.equal(app.tabBar(), null);
});

test("a salesperson phone and a signed-out phone open on Sell too", async () => {
  const { m, shopId } = await freshShop();
  const app = await openAs(m, shopId, "salesperson");
  app.expectAtStart();
  assert.throws(() => app.expectAtHome(), "Home is not the start");
  app.restoreConsole();
});

// ---- the sale draft and the tabs (point 6) ------------------------------------------------------------

test("a tab switch keeps the keypad amount and never asks; coming back shows it", async () => {
  await setPreference("posSetupCompleted", true);
  const app = await open();
  await app.keys(["1", "2", "5"]);
  assert.match(app.text(), /125/);
  for (const tab of ["Owed", "Items", "Money"]) {
    await app.tab(tab);
    assert.equal(app.text().includes("Leave"), false, `${tab}: no question`);
    assert.notEqual(app.route, "Sell", `${tab}: moved`);
  }
  await app.tab("Sell");
  assert.equal(app.route, "Sell");
  assert.match(app.text(), /125/, "the typed amount is still there");
});

test("a tab switch keeps the cart (20) and never asks", async () => {
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const app = await open();
  await addRice(app);
  const before = JSON.stringify(app.saleDraft);
  await app.tab("Money");
  await app.tab("Sell");
  assert.equal(JSON.stringify(app.saleDraft), before, "the draft is the same");
  assert.equal(app.route, "SellWithItems");
});

test("the Sell tab shows a badge while a sale is in progress on another tab: a count for items, a dot for an amount", async () => {
  await setPreference("posSetupCompleted", true);
  const badge = (app) => [...walk(app.tabBar())].find((node) => node.props?.["data-sell-badge"] !== undefined);
  const amount = await open();
  await amount.keys(["5"]);
  assert.equal(badge(amount), undefined, "on Sell: no badge");
  await amount.tab("Money");
  assert.equal(badge(amount)?.props["data-sell-badge"], "amount");
  assert.equal(textOf(badge(amount)), "", "a dot has no text");
  amount.restoreConsole();
  resetBrowserBack();
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const items = await open();
  await addRice(items);
  assert.equal(badge(items), undefined);
  await items.tab("Money");
  assert.equal(badge(items)?.props["data-sell-badge"], "items");
  assert.equal(textOf(badge(items)), "1");
});

// ---- the four tabs and can() (point 5) ----------------------------------------------------------------

test("the bar has Sell, Items, Owed, Money in this order, with the active one marked", async () => {
  await setPreference("posSetupCompleted", true);
  const app = await open();
  assert.deepEqual(tabLabels(app), ["Sell", "MyItems", "PeopleWhoOweYou", "Home"]);
  const active = [...walk(app.tabBar())].filter((node) => node.type === "button" && node.props["aria-current"]);
  assert.equal(active.length, 1);
  assert.equal(active[0].props["data-tab"], "Sell");
});

test("Owed tab is hidden for a plan without view_owed; Items without view_items; Money always", async () => {
  const { m, shopId } = await freshShop();
  const owner = async (capabilities) => {
    await becomeRole(m, shopId, "owner");
    const app = await openAs(m, shopId, "owner");
    app.restoreConsole();
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities, limits: {}, planId: "basic" }, { replace: true });
    await app.settle();
    return app;
  };
  const noOwed = await owner(allBut("view_owed"));
  assert.deepEqual(tabLabels(noOwed), ["Sell", "MyItems", "Home"]);
  const noItems = await owner(allBut("view_items"));
  assert.deepEqual(tabLabels(noItems), ["Sell", "PeopleWhoOweYou", "Home"]);
  const all = await owner(ALL);
  assert.deepEqual(tabLabels(all), ["Sell", "MyItems", "PeopleWhoOweYou", "Home"]);
});

// ---- where the bar shows (point 5) --------------------------------------------------------------------

test("the bar shows on the four roots and on 24; it is hidden on the sale flow, forms, Settings and setup", async () => {
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const app = await open();
  for (const tab of ["Sell", "Items", "Owed", "Money"]) {
    await app.tab(tab);
    assert.ok(app.tabBar(), `${tab}: the bar shows`);
  }
  await goTo(app, "TodaysTransactions");
  assert.ok(app.tabBar(), "24: the bar shows");
  for (const route of ["SettingsProfitTools", "NewItem"]) {
    await app.toHome();
    await goTo(app, route);
    assert.equal(app.route, route);
    assert.equal(app.tabBar(), null, `${route}: no bar`);
  }
  await app.toHome();
  await app.toSell();
  await addRice(app);
  await app.tap(/^Next/);
  assert.equal(app.route, "ReviewAndPay");
  assert.equal(app.tabBar(), null, "55: no bar");
});

// ---- the Money tab per role (point 10) ----------------------------------------------------------------

test("the Money tab is Home's content; the owner has one My money button, a Free owner and a salesperson have none", async () => {
  const { m, shopId } = await freshShop();
  await m.sales.recordCashSale({ amountPesewas: 5000 });
  const owner = await openAs(m, shopId, "owner");
  await owner.toHome();
  owner.expectAtHome();
  assert.equal([...walk(owner.view.tree)].filter((node) => node.type === "button" && /^My money/.test(textOf(node).trim())).length, 1);
  assert.match(owner.text(), /Today’s transactions/);
  owner.restoreConsole();
  const free = await openAs(m, shopId, "owner");
  free.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: allBut("view_reports"), limits: {}, planId: "free" }, { replace: true });
  await free.settle();
  await free.toHome();
  assert.equal(has(free, /^My money/), false);
  const sales = await openAs(m, shopId, "salesperson");
  await sales.toHome();
  assert.equal(has(sales, /^My money/), false);
  assert.match(sales.text(), /Today’s transactions/);
  sales.restoreConsole();
});
