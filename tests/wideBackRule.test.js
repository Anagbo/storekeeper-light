import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { amountFromItems, createRouteState, FROM_SETUP, isSidebarPageShowing, phoneBackState, phoneItemsBackShown, POS_ROUTES, pushRoute, SIDE_SECTIONS, sideSection, startRouteState, VIA_SIDEBAR, wideBackShown } from "../src/pos/routes.js";

// rules_global.wide_v2 H: one rule for Back on wide screens and one for the marked sidebar row, both in routes.js.
// What the page draws is checked in Edge (wideFrameEdge.test.js).

const BY_SIDEBAR = { [VIA_SIDEBAR]: true };
// A stack from the first page to the one showing: "Route" or ["Route", params].
const stack = (...pages) => pages
  .map((page) => (Array.isArray(page) ? page : [page, {}]))
  .reduce((state, [route, params]) => (state ? pushRoute(state, route, params) : createRouteState(route, params)), null);

test("Back: not on the first page, not on a page opened from the sidebar, only on one reached from another page", () => {
  assert.equal(wideBackShown(stack("SellWithItems")), false, "the start");
  assert.equal(wideBackShown(startRouteState()), false);
  for (const route of ["PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "Customers", "SettingsProfitTools", "Sell", "SellWithItems", "NotSent"]) {
    assert.equal(wideBackShown(stack("Home", [route, BY_SIDEBAR])), false, `${route} from the sidebar`);
    assert.equal(wideBackShown(stack("Home", route)), true, `${route} from Home`);
  }
  assert.equal(wideBackShown(stack("Home", ["MoreDetails", BY_SIDEBAR], "WhatSells")), true, "a screen of More details");
  assert.equal(wideBackShown(stack("Home", ["MyMoney", BY_SIDEBAR], "MoreDetails")), true, "More details from My money");
});

test("Back on Sell: 15, 20 and 55 are one page, so what counts is how that page was opened", () => {
  assert.equal(wideBackShown(stack("Sell", "SellWithItems")), false, "the Items choice on the first page");
  assert.equal(wideBackShown(stack("Home", ["Sell", BY_SIDEBAR], "SellWithItems")), false);
  assert.equal(wideBackShown(stack("Home", ["Sell", BY_SIDEBAR], "SellWithItems", "ReviewAndPay")), false);
  assert.equal(wideBackShown(stack("Home", "Sell", "SellWithItems")), true, "Sell opened by a button on Home");
  const keypad = amountFromItems(stack("Home", ["SellWithItems", BY_SIDEBAR]));
  assert.equal(keypad.current, "Sell");
  assert.equal(wideBackShown(keypad), false, "the Amount choice keeps how the page was opened");
  assert.equal(wideBackShown(amountFromItems(stack("Home", "SellWithItems"))), true);
});

test("the sign-in screens keep their own Back: no sidebar row leads out of them", () => {
  assert.equal(wideBackShown(stack("Home", ["SignIn", BY_SIDEBAR])), true);
});

test("the sidebar row of the page showing does nothing, on 20 and 55 as on 15", () => {
  for (const route of ["Sell", "SellWithItems", "ReviewAndPay"]) assert.equal(isSidebarPageShowing(stack(route), "Sell"), true, route);
  assert.equal(isSidebarPageShowing(stack("Home", "MyMoney"), "MyMoney"), true);
  assert.equal(isSidebarPageShowing(stack("Home", "MoreDetails", "WhatSells"), "MoreDetails"), false, "marked, but another page");
  assert.equal(isSidebarPageShowing(stack("Sell", "HowManyItem"), "Sell"), false);
});

test("the browser's Back on Owed returns to the page below on wide, to the start on the phone; on Collect to the page below", () => {
  const owed = stack("Home", "PeopleWhoOweYou");
  assert.equal(phoneBackState(owed, { wide: true }).current, "Home");
  assert.equal(phoneBackState(owed).params.startRoot, true);
  const collect = stack("Home", ["PeopleWhoOweYou", BY_SIDEBAR], ["CollectPayment", { debtId: "d1" }]);
  assert.equal(phoneBackState(collect, { wide: true }).current, "PeopleWhoOweYou");
  // rules_global.device_back_key point 2: closing the sheet leaves the screen under it, on the phone too.
  assert.equal(phoneBackState(collect).current, "PeopleWhoOweYou");
});

test("every screen of the app has its marked row decided", () => {
  assert.deepEqual(Object.keys(SIDE_SECTIONS).sort(), Object.keys(POS_ROUTES).sort());
});

test("the marked row: the section of the page shown", () => {
  const cases = [
    ["Sell", stack("Home", "SellWithItems")],
    ["Sell", stack("SellWithItems", "ReviewAndPay")],
    ["Sell", stack("SellWithItems", "HowManyItem")],
    ["Sell", stack("SellWithItems", ["SplitPayment", {}], "WhoOwesYou", "NewPerson")],
    ["Sell", stack(["SaleRecorded", {}])],
    ["TodaysTransactions", stack("Home", "TodaysTransactions", ["SaleRecorded", { viewSaleId: "s1" }])],
    ["MoreDetails", stack("MyMoney", "MoreDetails")],
    ["MoreDetails", stack("Home", "MoreDetails", "WhatSells")],
    ["MoreDetails", stack("Home", "MoreDetails", "HowMyStockFared")],
    ["MoreDetails", stack("Home", "MoreDetails", "CustomersAndSellers")],
    ["MoreDetails", stack("Home", "MoreDetails", "HowMyStockFared", "ItemDeliveries")],
    ["MyItems", stack("Home", "MyItems", "ItemDeliveries")],
    ["MyItems", stack("Home", "MyItems", "EditItem")],
    ["MyItems", stack("Home", "MyItems", "NewItem")],
    ["MyItems", stack("Home", "MyItems", "StockArrived")],
    ["MyMoney", stack("Home", "MyMoney", "YouOweSuppliers", "StockArrived")],
    ["SettingsProfitTools", stack("Home", "SettingsProfitTools", "StaffAndDevices", "AddSalesperson")],
    ["SettingsProfitTools", stack("Home", ["AddShop", { fromShops: true }])],
    ["SettingsProfitTools", stack("Home", "SettingsProfitTools", "PaymentSettings", "MoMoSetup")],
    ["SettingsProfitTools", stack("Home", "MoMoSetup")],
    ["Sell", stack("SellWithItems", "MoMoChoice", "MoMoDirect", "PaymentSettings")],
    ["PeopleWhoOweYou", stack("Home", "PeopleWhoOweYou", "WhoOwesYou")],
    ["PeopleWhoOweYou", stack("Home", "DebtorDetail")],
    ["PeopleWhoOweYou", stack("Home", "PeopleWhoOweYou", "CollectPayment")],
    ["Home", stack("Home", "CollectPayment")],
    ["PeopleWhoOweYou", stack("Home", "CollectPayment", ["SplitPayment", { debtId: "d1" }])],
    ["Sell", stack("SellWithItems", "WhoOwesYou", "ALittleAtATime", ["SplitPayment", { installmentSplit: true }])],
    ["PeopleWhoOweYou", stack(["CustomerSignature", { next: { route: "ManualDebtSaved", params: {} } }])],
    ["Sell", stack(["CustomerSignature", { next: { route: "CreditSaved", params: {} } }])],
    ["PeopleWhoOweYou", stack("Home", "PeopleWhoOweYou", "DebtorDetail", "CustomerSignature")],
    ["Home", stack("Home", "SpentMoney", "StockOnCredit")],
    // sweep_30b point 50 (24 Dec 2026): 59 is a sale also when no page of the sale is below it.
    ["Sell", stack("SellWithItems", "MoMoPayment", "MoMoNotCompleted")],
    ["Sell", stack("Home", "MoMoNotCompleted")],
    ["Sell", stack("MoMoNotCompleted")],
    ["MyMoney", stack("MyMoney", "NotSent")],
    [null, stack("Home", ["SignIn", BY_SIDEBAR])]
  ];
  for (const [row, state] of cases) assert.equal(sideSection(state), row, [...state.history.map((entry) => entry.current), state.current].join(" > "));
});

// rules_global.items_page point 5 (24 Dec 2026): the phone's Items has Back only when the setup card on Home opened it.
test("phone Items: Back from the setup card, also after a trip to an item; none from its tab or anywhere else", () => {
  const fromCard = stack("Home", ["MyItems", { [FROM_SETUP]: true }]);
  assert.equal(phoneItemsBackShown(fromCard), true);
  assert.equal(phoneBackState(fromCard).current, "Home", "Back returns to Home");
  assert.equal(phoneItemsBackShown(phoneBackState(pushRoute(fromCard, "EditItem", { itemId: "i1" }))), true, "back on Items from an item");
  assert.equal(phoneItemsBackShown(stack("MyItems")), false, "its tab");
  assert.equal(phoneItemsBackShown(stack("Home", ["MyItems", { itemsFilter: "low" }])), false, "another way from Home");
  assert.equal(phoneItemsBackShown(stack("Home", ["ConnectShop", { [FROM_SETUP]: true }])), false, "Items only");
});

test("no screen decides Back for the sidebar by itself: ScreenHeader follows the shell", () => {
  const read = (file) => readFileSync(new URL(`../src/pos/${file}`, import.meta.url), "utf8");
  for (const file of ["Sell.jsx", "SellWithItemsWide.jsx", "OwedScreens.jsx", "TodaysTransactions.jsx", "MyMoney.jsx", "SettingsScreens.jsx", "ItemScreens.jsx", "MoreDetails.jsx", "NotSent.jsx"]) {
    assert.doesNotMatch(read(file), /wideBackShown|PageBackContext|onBack=\{[^}]*(viaSidebar|VIA_SIDEBAR|fromSetup)/, file);
  }
  assert.equal(read("PosApp.jsx").match(/wideBackShown\(/g).length, 2, "the page, and Sell behind the dialogs 37 and 38");
});
