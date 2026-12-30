import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { isAtHomeRoot, isAtRoot, resetBrowserBack } from "../src/pos/browserBack.js";
import { landingState, startStateFor } from "../src/pos/ownerRoutes.js";
import { createRouteState, leaveAuthFlowState, phoneBackState, signInAgainState, startRouteState } from "../src/pos/routes.js";
import { VIEWER_CAPABILITIES } from "../src/sync/capabilities.js";
import { becomeRole, freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { walk } from "./helpers/renderJsx.js";

// rules_global.view_only_owner: without the right sell nobody lands on Sell. The start, a screen that is refused, Back and
// signing in end on Home; the bar has four equal tabs and no circle; the rail and the sidebar have no Sell row.
const looks = (name) => VIEWER_CAPABILITIES.includes(name);
const sells = () => true;
let app;

beforeEach(() => resetBrowserBack());
afterEach(() => app?.restoreConsole());

const slots = () => [...walk(app.tabBar())].filter((node) => node.type === "button");
const names = (nodes, key) => nodes.map((node) => node.props[key]);
const sideRows = () => names([...walk(app.sideNav())].filter((node) => node.type === "button" && node.props["data-side-row"] !== undefined), "data-side-row");

async function open(role, { seed, ...options } = {}) {
  const { m, shopId } = await freshShop();
  await seed?.(m);
  app = await openAs(m, shopId, role, options);
  return { m, shopId };
}
const twoItems = async (m) => { for (const name of ["Rice", "Beans"]) await m.products.createProduct({ name, pricePesewas: 1_000 }); };

test("no sell: the start and a refused screen are Home; with sell they are Sell, as before", () => {
  assert.deepEqual(startStateFor(looks), createRouteState("Home"));
  assert.deepEqual(startStateFor(sells, { newShop: true }), startRouteState({ newShop: true }));
  for (const route of ["Sell", "SellWithItems", "CollectPayment", "SpentMoney", "PriceLevels"]) assert.deepEqual(landingState(createRouteState(route), looks), createRouteState("Home"), route);
  // Signed in (74, 78), over nothing or over Sell, and Back from a sign-in screen opened after a reload.
  const onSell = { current: "SignIn", params: {}, history: [startRouteState()] };
  for (const state of [createRouteState("SignIn"), onSell, signInAgainState(createRouteState("SignIn"))]) {
    assert.deepEqual(landingState(leaveAuthFlowState(state), looks), createRouteState("Home"));
    assert.deepEqual(landingState(phoneBackState(state), looks), createRouteState("Home"));
  }
  const items = createRouteState("MyItems");
  assert.equal(landingState(items, looks), items);
  assert.equal(isAtRoot(createRouteState("Home")), false, "for everyone else Home goes Back to Sell");
  assert.equal(isAtHomeRoot(createRouteState("Home")), true);
  assert.equal(isAtHomeRoot({ current: "Home", params: {}, history: [items] }), false);
});

for (const [name, seed] of [["no items", undefined], ["two items", twoItems]]) {
  test(`viewer on the phone, ${name}: starts on Home, four equal tabs, no circle and no space for it`, async () => {
    await open("viewer", { seed });
    app.expectAtHome();
    assert.equal(app.state.history.length, 0);
    assert.deepEqual(names(slots(), "data-tab"), ["Home", "MyItems", "PeopleWhoOweYou", "MyMoney"]);
    for (const slot of slots()) assert.match(slot.props.className, /\bflex-1\b/);
    const nodes = [...walk(app.view.tree)];
    for (const mark of ["data-sell-slot", "data-sell-circle", "data-sell-badge", "data-tab-float-space", "data-sale-strip"]) assert.equal(nodes.some((node) => node.props?.[mark] !== undefined), false, mark);
    for (const [tab, route] of [["Items", "MyItems"], ["Owed", "PeopleWhoOweYou"], ["Money", "MyMoney"], ["Home", "Home"]]) {
      await app.tab(tab);
      assert.equal(app.route, route);
      assert.deepEqual(names(slots().filter((slot) => slot.props["aria-current"] === "page"), "data-tab"), [route]);
    }
    assert.deepEqual(app.errors, []);
  });
}

test("viewer on the phone: Back from every tab is Home, once; on Home the press leaves the app", async () => {
  await open("viewer", { seed: twoItems });
  const { history } = window;
  assert.equal(history.index, 0, "no extra entry at the start");
  for (const tab of ["Items", "Owed", "Money"]) {
    await app.tab(tab);
    assert.equal(history.index, 1, `${tab}: one Back`);
    await app.phoneBack();
    app.expectAtHome(tab);
    assert.equal(history.index, 0, `${tab}: at the root again`);
    await app.phoneBack();
    app.expectAtHome("nothing below Home, and no empty page");
  }
});

test("viewer: a way to a sale or a collection ends on Home, and nobody is asked who is selling", async () => {
  await open("viewer", { seed: twoItems });
  for (const [route, params] of [["Sell"], ["SellWithItems"], ["ReviewAndPay", { amountPesewas: 100 }], ["CollectPayment", { debtId: "d" }], ["SplitPayment", { debtId: "d" }], ["WhoOwesYou"], ["NewPerson"], ["Customers"], ["StockArrived"], ["SpentMoney"]]) {
    await app.tab("Items");
    await goTo(app, route, params);
    app.expectAtHome(route);
    assert.equal(app.state.history.length, 0, route);
  }
  assert.doesNotMatch(app.text(), /Who is selling/);
});

for (const [width, mode] of [[768, "rail"], [1280, "sidebar"]]) {
  test(`viewer on wide (${mode}): starts on Home, no Sell row, every row opens its page`, async () => {
    await open("viewer", { seed: twoItems, width });
    app.expectAtHome();
    assert.deepEqual(sideRows(), ["Home", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "SettingsProfitTools"]);
    for (const route of sideRows()) {
      await app.side(route);
      assert.equal(app.route, route);
    }
    assert.deepEqual(app.errors, []);
  });
}

test("viewer: his role coming in on Sell takes him to Home; signing in on Settings leaves him there", async () => {
  const { m, shopId } = await open("salesperson", { seed: twoItems });
  app.expectAtStart();
  await becomeRole(m, shopId, "viewer");
  await app.settle();
  app.expectAtHome();
  await app.menuRow("Settings");
  assert.equal(app.route, "SettingsProfitTools");
  await app.phoneBack();
  app.expectAtHome();
});

for (const role of ["owner", "salesperson"]) {
  test(`${role}: starts on Sell, with the circle in the middle, and Home goes Back to Sell, as before`, async () => {
    await open(role, { seed: twoItems });
    assert.equal(app.route, "SellWithItems");
    assert.deepEqual(names(slots(), "data-tab"), role === "owner"
      ? ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"]
      : ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"]);
    assert.ok([...walk(app.view.tree)].some((node) => node.props?.["data-tab-float-space"] !== undefined));
    await app.tab("Home");
    assert.equal(window.history.index, 1);
    await app.phoneBack();
    assert.equal(app.route, "SellWithItems");
  });
}
