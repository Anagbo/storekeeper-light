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

// layout_v2 points 5 and 10 (V2-3b, 18 Dec 2026), in the app: the five slots in order (Home, Items, Sell, Owed,
// Money), can() per slot, aria-current on the active slot (Sell included), the badge on the circle, Sell's tap,
// the Money slot is My money 33 and Home's content has no My money button. Sizes, the centre and the float are
// measured in real Edge: tests/fiveSlotBarEdge.test.js.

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

const slots = (app) => [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => node.props["data-tab"]);
const sides = (app) => Object.fromEntries([...walk(app.tabBar())].filter((node) => node.props?.["data-tab-side"]).map((node) => [node.props["data-tab-side"], [...walk(node)].filter((n) => n.type === "button").map((n) => n.props["data-tab"])]));
const current = (app) => [...walk(app.tabBar())].filter((node) => node.type === "button" && node.props["aria-current"] === "page").map((node) => node.props["data-tab"]);
const myMoneyButtons = (app) => [...walk(app.view.tree)].filter((node) => node.type === "button" && /^My money/.test(textOf(node).trim())).length;

async function ownerWith(capabilities, planId = "basic") {
  const { m, shopId } = await freshShop();
  await becomeRole(m, shopId, "owner");
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities, limits: {}, planId }, { replace: true });
  await app.settle();
  return { app, m, shopId };
}

test("five slots in this order: Home, Items, Sell, Owed, Money; Home and Items left of Sell, Owed and Money right", async () => {
  await setPreference("posSetupCompleted", true);
  const app = await open();
  assert.deepEqual(slots(app), ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"]);
  assert.deepEqual(sides(app), { left: ["Home", "MyItems"], right: ["PeopleWhoOweYou", "MyMoney"] });
  const words = [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => textOf(node).trim());
  assert.deepEqual(words, ["Home", "Items", "Sell", "Owed", "Money"], "each slot's word is always there");
});

test("a slot shows only if can() allows its root: Money needs view_reports, Items view_items, Owed view_owed; Home and Sell always", async () => {
  assert.deepEqual(slots((await ownerWith(allBut("view_reports"), "free")).app), ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"], "a Free owner: Today where Money is not");
  assert.deepEqual(slots((await ownerWith(allBut("view_items"))).app), ["Home", "Sell", "PeopleWhoOweYou", "MyMoney"], "no view_items: no Items");
  assert.deepEqual(slots((await ownerWith(allBut("view_owed"))).app), ["Home", "MyItems", "Sell", "MyMoney"], "no view_owed: no Owed");
  const bare = (await ownerWith(allBut("view_owed", "view_reports", "view_items", "view_today"))).app;
  assert.deepEqual(slots(bare), ["Home", "Sell"], "Home and Sell always");
  assert.deepEqual(sides(bare), { left: ["Home"], right: [] }, "an empty side stays as a side (Sell never moves), no empty tab");
  const { m, shopId } = await freshShop();
  const sales = await openAs(m, shopId, "salesperson");
  sales.restoreConsole();
  assert.equal(slots(sales).includes("MyMoney"), false, "a salesperson: no Money");
});

test("aria-current is on the active slot, Sell included; 24 and 25 are Home's", async () => {
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const app = await open();
  assert.deepEqual(current(app), ["Sell"], "Sell (20) marks Sell");
  for (const [tab, route] of [["Home", "Home"], ["Items", "MyItems"], ["Owed", "PeopleWhoOweYou"], ["Money", "MyMoney"]]) {
    await app.tab(tab);
    assert.equal(app.route, route);
    assert.deepEqual(current(app), [route], `${tab}: marked`);
  }
  await app.menuRow("Today’s transactions");
  assert.equal(app.route, "TodaysTransactions");
  assert.deepEqual(current(app), ["Home"], "24 is under Home");
});

test("the Money slot opens My money 33 with the bar; Home's content has no My money button", async () => {
  const { m, shopId } = await freshShop();
  await m.sales.recordCashSale({ amountPesewas: 5000 });
  const owner = await openAs(m, shopId, "owner");
  owner.restoreConsole();
  await owner.tab("Money");
  assert.equal(owner.route, "MyMoney");
  assert.ok(owner.tabBar(), "33 shows the bar");
  await owner.tab("Home");
  owner.expectAtHome();
  assert.equal(myMoneyButtons(owner), 0, "no My money button on Home");
  assert.match(owner.text(), /Today’s transactions/, "Today’s transactions stays a button on Home");
});

test("a Free owner and a salesperson never reach My money 33", async () => {
  const { app: free } = await ownerWith(allBut("view_reports"), "free");
  await goTo(free, "MyMoney");
  assert.notEqual(free.route, "MyMoney", "a Free owner is turned away from 33");
  await free.tab("Home");
  assert.equal(has(free, /^My money/), false);
  const { m, shopId } = await freshShop();
  const sales = await openAs(m, shopId, "salesperson");
  sales.restoreConsole();
  await goTo(sales, "MyMoney");
  assert.notEqual(sales.route, "MyMoney", "a salesperson is turned away from 33");
});

test("the sale badge sits on the Sell circle; tapping Sell keeps the sale and returns to Sell's root", async () => {
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Rice", pricePesewas: 1000 });
  const app = await open();
  await app.tap(/^Rice/);
  await app.tap(/^Add 1/);
  const circle = () => [...walk(app.tabBar())].find((node) => node.props?.["data-sell-circle"] !== undefined);
  const badge = () => [...walk(circle())].find((node) => node.props?.["data-sell-badge"] !== undefined);
  assert.equal(badge(), undefined, "on Sell: no badge");
  await app.tab("Home");
  assert.equal(badge()?.props["data-sell-badge"], "items", "the badge is inside the circle");
  assert.equal(textOf(badge()), "1");
  const before = JSON.stringify(app.saleDraft);
  await app.tab("Sell");
  assert.equal(app.route, "SellWithItems", "Sell's root");
  assert.equal(JSON.stringify(app.saleDraft), before, "the draft is kept");
  await app.tab("Sell");
  assert.equal(app.route, "SellWithItems", "Sell on Sell stays on Sell's root");
});
