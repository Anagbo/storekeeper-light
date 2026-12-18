import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { POS_ROUTES, backRoute, createRouteState, pushRoute, replaceRoute } from "../src/pos/routes.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// Typed values on 19 (amount paid today and how it is paid) and 53 (amount and note) live in the route
// params, like the split parts on 16 and 27, so Menu > Settings > Back restores them; 55's Cash/MoMo/Owe
// choice lives in the sale-draft store since V2-3 (layout_v2 point 8). Not covered, by decision: the
// search text on 17 and taps on 18 that were never carried in the params.
after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

const appSource = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");

function makeApp(route, params) {
  const app = { state: createRouteState(route, params) };
  app.navigate = (to, next = {}) => { app.state = pushRoute(app.state, to, next); };
  app.back = () => { app.state = backRoute(app.state); };
  app.updateParams = (next) => { app.state = replaceRoute(app.state, app.state.current, { ...app.state.params, ...next }); };
  // Menu > Settings > Back, as the header and the drawer do it: the drawer is not navigation (wiring 23),
  // so Settings is pushed on this screen and Back returns straight to it.
  app.tripToSettings = () => {
    app.navigate(POS_ROUTES.SettingsProfitTools);
    app.back();
  };
  return app;
}
// The element itself (an input or a button), by its accessible name. 19's amount fields are MoneyFields:
// the name is the label plus the shop currency ("Amount paid today, Ghana cedis", rules_global.money_fields).
const byLabel = (tree, label) => [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.["aria-label"] === label);
const PAID_TODAY = "Amount paid today, Ghana cedis";
const exact = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && textOf(node) === label);
const pressedButton = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && "aria-pressed" in (node.props ?? {}) && textOf(node) === label);

// ---- 19 ----------------------------------------------------------------------------------------------

async function mount19(app) {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  return () => render({ type: CreditScreens, props: {
    route: "ALittleAtATime", params: app.state.params, onBack: app.back, onNavigate: app.navigate,
    onUpdateParams: app.updateParams, onReturnToSplit() {}, onSaveCredit() {}
  } });
}
const params19 = { amountPesewas: 6000, customer: { name: "Ama", totalDebtPesewas: 0 }, installmentAmount: "20", frequency: "weekly", startToday: true };

test("19: the amount paid today survives Menu > Settings > Back", async () => {
  const app = makeApp("ALittleAtATime", params19);
  const mount = await mount19(app);
  let view = mount();
  byLabel(view.tree, PAID_TODAY).props.onChange({ target: { value: "15.50" } });
  assert.equal(app.state.params.todayPaymentAmount, "15.50", "kept in the route params");
  app.tripToSettings();
  assert.equal(app.state.current, "ALittleAtATime");
  view = mount();
  assert.equal(byLabel(view.tree, PAID_TODAY).props.value, "15.50");
});

test("19: how it is paid (Cash chosen after MoMo) survives the same trip", async () => {
  const app = makeApp("ALittleAtATime", { ...params19, paymentMethod: "momo", momoMethod: "direct" });
  const mount = await mount19(app);
  let view = mount();
  assert.equal(pressedButton(view.tree, "MoMo")?.props["aria-pressed"], true, "starts on MoMo");
  pressedButton(view.tree, "Cash").props.onClick();
  assert.equal(app.state.params.paymentMethod, "cash");
  app.tripToSettings();
  view = mount();
  assert.equal(pressedButton(view.tree, "Cash").props["aria-pressed"], true);
  assert.equal(pressedButton(view.tree, "MoMo").props["aria-pressed"], false);
});

test("19: nothing is written to the params until something is typed or chosen", async () => {
  const app = makeApp("ALittleAtATime", params19);
  const before = JSON.stringify(app.state.params);
  (await mount19(app))();
  assert.equal(JSON.stringify(app.state.params), before);
});

// ---- 53 ----------------------------------------------------------------------------------------------

async function mount53(app) {
  const { ManualDebtAmount } = await loadJsx("src/pos/ManualDebtScreens.jsx");
  return () => render({ type: ManualDebtAmount, props: {
    params: app.state.params, onBack: app.back, onNavigate: app.navigate, onUpdateParams: app.updateParams, onSaveManualDebt: async () => {}
  } });
}
const noteField = (tree) => [...walk(tree)].find((node) => node.type === "input" && node.props?.placeholder === "What for? (optional)");

test("53: the typed amount and note survive Menu > Settings > Back", async () => {
  const app = makeApp(POS_ROUTES.ManualDebtAmount, { customer: { name: "Ama" } });
  const mount = await mount53(app);
  let view = mount();
  for (const key of ["1", "2", ".", "5"]) {
    exact(view.tree, key).props.onClick();
    view.rerender();
  }
  noteField(view.tree).props.onChange({ target: { value: "Rice and oil" } });
  view.rerender();
  assert.match(textOf(view.tree), /(?<!GH)₵12\.50/);
  assert.equal(app.state.params.debtAmountText, "12.5");
  assert.equal(app.state.params.note, "Rice and oil");
  app.tripToSettings();
  view = mount();
  assert.match(textOf(view.tree), /(?<!GH)₵12\.50/);
  assert.equal(noteField(view.tree).props.value, "Rice and oil");
});

test("53: Delete is remembered, and a fast second tap in the same frame is not lost", async () => {
  const app = makeApp(POS_ROUTES.ManualDebtAmount, { customer: { name: "Ama" } });
  const mount = await mount53(app);
  const view = mount();
  exact(view.tree, "9").props.onClick();
  exact(view.tree, "9").props.onClick();      // same frame: the screen has not re-rendered in between
  assert.equal(app.state.params.debtAmountText, "99");
  byLabel(view.tree, "Delete last digit").props.onClick();
  assert.equal(app.state.params.debtAmountText, "9");
});

test("53: coming Back from 18 (the next screen) shows the amount and note again", async () => {
  const app = makeApp(POS_ROUTES.ManualDebtAmount, { customer: { name: "Ama" } });
  const mount = await mount53(app);
  let view = mount();
  for (const key of ["5"]) {
    exact(view.tree, key).props.onClick();
    view.rerender();
  }
  noteField(view.tree).props.onChange({ target: { value: "Bread" } });
  app.navigate(POS_ROUTES.WhenWillTheyPay, { ...app.state.params, amountPesewas: 500, note: "Bread" });
  app.back();
  view = mount();
  assert.match(textOf(view.tree), /(?<!GH)₵5\.00/);
  assert.equal(noteField(view.tree).props.value, "Bread");
});

// ---- 55 ----------------------------------------------------------------------------------------------

async function mount55(app) {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  return () => render({ type: ReviewAndPay, props: {
    params: app.state.params, onBack: app.back, onNavigate: app.navigate, onUpdateParams: app.updateParams, onSaveSale: async () => {}
  } });
}
const cart = [saleLine({ productId: productIdFor(1), name: "Sugar", quantity: 2, unitPricePesewas: 500 })];
// layout_v2 point 8 step a (V2-3): 55's choice is the sale-draft store's charge draft, no longer its route params.
// The store of the bundle that drew 55 (saleDraft.js publishes it for tests).
const storedChoice = () => globalThis.__posSaleDraft?.get().ReviewAndPay?.paymentChoice;

test("55: the Cash choice is kept in the sale-draft store and restored after Menu > Settings > Back", async () => {
  const app = makeApp(POS_ROUTES.ReviewAndPay, { saleItems: cart });
  const mount = await mount55(app);
  let view = mount();
  pressedButton(view.tree, "Cash").props.onClick();
  assert.equal(storedChoice(), "cash");
  assert.equal("paymentChoice" in app.state.params, false, "not in the route params");
  app.tripToSettings();
  assert.equal(app.state.current, POS_ROUTES.ReviewAndPay);
  view = mount();
  assert.equal(pressedButton(view.tree, "Cash").props["aria-pressed"], true);
  assert.equal(app.state.params.saleItems.length, 1, "the cart is untouched");
});

// one_path_select_first 2 to 4 (ITEM 26, replaces “55: MoMo and Owe leave the screen”): MoMo, Owe and
// Split only select and the choice is kept in the params; Next opens 61, 17 or 16; Back returns with
// the choice still selected; a kept MoMo choice can never be saved by the bottom button.
const choiceButton = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && "aria-pressed" in (node.props ?? {}) && (textOf(node).trim() === label || node.props["aria-label"] === label));
const bottomButton = (tree) => [...walk(tree)].filter((node) => node.type === "button" && /^(Done|Next)$/.test(textOf(node).trim())).at(-1);

for (const [label, choice, route] of [["MoMo", "momo", POS_ROUTES.MoMoChoice], ["Owe", "owe", POS_ROUTES.WhoOwesYou], ["Split payment", "split", POS_ROUTES.SplitPayment]]) {
  test(`55: ${label} only selects and is kept in the sale-draft store; Next opens ${route}; Back shows it still selected`, async () => {
    const saves = [];
    const app = makeApp(POS_ROUTES.ReviewAndPay, { saleItems: cart });
    const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
    const mount = () => render({ type: ReviewAndPay, props: { params: app.state.params, onBack: app.back, onNavigate: app.navigate, onUpdateParams: app.updateParams, onSaveSale: async (details) => { saves.push(details); } } });
    let view = mount();
    choiceButton(view.tree, label).props.onClick();
    assert.equal(app.state.current, POS_ROUTES.ReviewAndPay, "the tap navigates nowhere");
    assert.equal(storedChoice(), choice);
    assert.equal("paymentChoice" in app.state.params, false, "not in the route params");
    view = mount();
    assert.equal(choiceButton(view.tree, label).props["aria-pressed"], true, "selected");
    assert.equal(choiceButton(view.tree, "Cash").props["aria-pressed"], false);
    assert.equal(textOf(bottomButton(view.tree)).trim(), "Next");
    bottomButton(view.tree).props.onClick();
    assert.equal(app.state.current, route);
    assert.equal(app.state.params.saleItems.length, 1, "the whole cart travels");
    assert.equal("paymentChoice" in app.state.params, false, "55's choice is not handed on");
    assert.equal(saves.length, 0, "Next saves nothing");
    app.back();
    assert.equal(app.state.current, POS_ROUTES.ReviewAndPay);
    view = mount();
    assert.equal(choiceButton(view.tree, label).props["aria-pressed"], true, "back with the choice still selected");
  });
}

// ---- the app -----------------------------------------------------------------------------------------

test("PosApp gives 19, 53 and 55 onUpdateParams", () => {
  for (const name of ["CreditScreens", "ManualDebtAmount", "ReviewAndPay"]) {
    const at = appSource.indexOf(`<${name}`);
    assert.ok(at >= 0, `${name} is rendered`);
    assert.match(appSource.slice(at, appSource.indexOf("/>", at)), /onUpdateParams=\{updateCurrentParams\}/, name);
  }
});