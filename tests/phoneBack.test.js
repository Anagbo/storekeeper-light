import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { createBrowserBack, hasOpenSheet, holdBack, registerBackHandler, resetBrowserBack, backIsHeld } from "../src/pos/browserBack.js";
import { createRouteState, navigateState, phoneBackState, backRoute, startRouteState } from "../src/pos/routes.js";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// The phone's back button / swipe back, simulated: a fake window.history and popstate, with Chrome's rule for
// its back button. A push with no tap since the last back or forward marks every entry of the page, and the
// button jumps over marked entries (history.go from the page does not); a tap clears the marks.
// pressBack() is the phone's button: it leaves the page when there is no unmarked entry behind.

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };

function fakeHistory() {
  const history = {
    entries: [{ state: null, skip: false }],
    index: 0,
    left: false,
    activated: true,
    onPop: null,
    get state() { return this.entries[this.index].state; },
    pushState(state) {
      this.entries.splice(this.index + 1);
      this.entries.push({ state, skip: false });
      this.index += 1;
      if (!this.activated) for (const entry of this.entries) entry.skip = true;
    },
    replaceState(state) { this.entries[this.index] = { ...this.entries[this.index], state }; },
    go(steps) {
      const to = this.index + steps;
      if (to < 0) { this.left = true; return; }
      if (to >= this.entries.length) return;
      this.index = to;
      this.activated = false;
      this.onPop?.({ state: this.state });
    },
    back() { this.go(-1); },
    forward() { this.go(1); },
    button() {
      let to = this.index - 1;
      while (to >= 0 && this.entries[to].skip) to -= 1;
      if (to < 0) { this.left = true; return; }
      this.go(to - this.index);
    },
    tap() {
      this.activated = true;
      for (const entry of this.entries) entry.skip = false;
    }
  };
  return history;
}

// layout_v2 point 2: the app opens on Sell and Sell is the root the phone back leaves from; Home is the Money tab root,
// whose Back goes to Sell (backRoute fallback).
function app(start = startRouteState(), { goBack } = {}) {
  const history = fakeHistory();
  const sim = { state: start, history };
  sim.commit = (update) => {
    sim.state = typeof update === "function" ? update(sim.state) : update;
    sim.controller.sync(sim.state);
  };
  sim.controller = createBrowserBack({
    history,
    getState: () => sim.state,
    goBack: goBack ?? (() => sim.commit(phoneBackState)),
    previousState: phoneBackState,
    defer: (run) => run()
  });
  history.onPop = (event) => sim.controller.onPopState(event);
  sim.controller.sync(sim.state);
  sim.tap = () => { history.tap(); sim.controller.noteTap?.(); };
  sim.go = (route, params = {}) => { sim.tap(); sim.commit((state) => navigateState(state, route, params)); };
  sim.pressBack = () => history.button();
  return sim;
}

beforeEach(() => resetBrowserBack());

const SELL_DRAFT = { amountText: "125", paymentMethod: "cash", amountPesewas: 12500 };

test("back at Home with nothing behind leaves the app (never trapped)", () => {
  const sim = app();
  assert.equal(sim.history.entries.length, 1, "no extra entry on Home");
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

const paths = {
  "Add items": [["SellWithItems", { amountPesewas: 12500 }]],
  "Owe, 17 then 18": [["WhoOwesYou", { amountPesewas: 12500 }], ["WhenWillTheyPay", { amountPesewas: 12500 }]],
  "Split": [["SplitPayment", { amountPesewas: 12500 }]],
  "MoMo, 61 then 62": [["MoMoChoice", { amountPesewas: 12500 }], ["MoMoDirect", { amountPesewas: 12500 }]]
};

for (const [name, steps] of Object.entries(paths)) {
  test(`phone back from ${name} returns step by step to 15 with its draft, then Home, then leaves`, () => {
    const sim = app();
    sim.go("Sell", SELL_DRAFT);
    for (const [route, params] of steps) sim.go(route, params);
    for (let index = steps.length - 1; index >= 1; index -= 1) {
      sim.pressBack();
      assert.equal(sim.state.current, steps[index - 1][0]);
    }
    sim.pressBack();
    assert.equal(sim.state.current, "Sell");
    // Wiring 16 (11 Nov 2026): Back from 16 also keeps the split draft in 15's params (splitDraft).
    const expected = name === "Split" ? { ...SELL_DRAFT, splitDraft: { amountPesewas: 12500 } } : SELL_DRAFT;
    assert.deepEqual(sim.state.params, expected, "the draft is kept, as with the on-screen Back");
    sim.pressBack();
    assert.equal(sim.state.current, "Sell");
    assert.equal(sim.history.left, false);
    sim.pressBack();
    assert.equal(sim.history.left, true);
  });
}

// The Menu drawer (wiring 23) is an open sheet for the phone's back button, as PosApp registers it
// (useBackHandler(menuOpen, ...)); opening it does not touch the route state.
function openDrawer(sim) {
  sim.tap();
  const drawer = { open: true };
  drawer.close = registerBackHandler(() => { drawer.open = false; drawer.close(); });
  return drawer;
}

test("Menu drawer > Settings > phone back returns to 15 with its draft (not to the drawer)", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  const drawer = openDrawer(sim);
  drawer.close(); // choosing a row closes the drawer, then goes to that screen
  sim.go("SettingsProfitTools");
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  assert.deepEqual(sim.state.params, SELL_DRAFT);
});

test("the phone back with the drawer open closes it; the page, its draft and its history stay", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  const before = JSON.stringify(sim.state);
  for (let index = 0; index < 5; index += 1) {
    const drawer = openDrawer(sim);
    assert.equal(JSON.stringify(sim.state), before, "opening adds no in-app history entry");
    sim.pressBack();
    assert.equal(drawer.open, false, "back closed the drawer");
    assert.equal(JSON.stringify(sim.state), before);
  }
  assert.equal(sim.history.index, 1, "one entry for the screen; the drawer's own is used up each time");
  assert.equal(sim.history.entries.length, 3, "and never more than one for the drawer");
  sim.pressBack();
  assert.equal(sim.state.current, "Sell", "the next back is the page's own back");
});

test("drawer open on Home with nothing behind: back closes it instead of leaving; the next back leaves", () => {
  const sim = app();
  const drawer = openDrawer(sim);
  sim.pressBack();
  assert.equal(drawer.open, false);
  assert.equal(sim.history.left, false);
  assert.equal(sim.state.current, "Sell");
  assert.deepEqual(sim.state.history, []);
  sim.pressBack();
  assert.equal(sim.history.left, true, "one press leaves the app, no stale entry to press through");
});

// rules_global.device_back_key: the cause of "back once, then the app closes". The entry put back from inside a
// back press had no tap behind it, so the phone's button jumped over every entry of the app.
test("three screens deep, each press of the phone's button goes back one screen; only the start leaves", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("WhoOwesYou");
  sim.go("WhenWillTheyPay");
  for (const expected of ["WhoOwesYou", "Sell", "Sell"]) {
    sim.pressBack();
    assert.equal(sim.history.left, false);
    assert.equal(sim.state.current, expected);
  }
  assert.deepEqual(sim.state.history, []);
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

test("the browser history is exactly as deep as the app's stack", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("WhoOwesYou");
  sim.go("WhenWillTheyPay");
  sim.go("ALittleAtATime");
  assert.equal(sim.history.index, 4);
  sim.tap();
  sim.commit(backRoute);
  assert.equal(sim.history.index, 3, "the on-screen Back uses up an entry too");
  sim.tap();
  sim.commit(createRouteState("PeopleWhoOweYou"));
  assert.equal(sim.history.index, 1, "tabs do not stack");
});

test("a question the back press opens adds no entry: the screen's entry is put back, and back again is Stay", () => {
  let close = null;
  const sim = app(startRouteState(), {
    goBack: () => { close = registerBackHandler(() => { close(); close = null; }); }
  });
  sim.go("MyItems");
  sim.go("EditItem", { itemId: "a" });
  for (let round = 0; round < 3; round += 1) {
    sim.pressBack();
    assert.ok(close, "the question is open");
    assert.equal(sim.history.index, 2);
    sim.pressBack();
    assert.equal(close, null, "Stay");
    assert.equal(sim.state.current, "EditItem");
    assert.equal(sim.history.index, 2);
    assert.equal(sim.history.left, false);
  }
});

test("a screen with no Back (76) stays, however often back is pressed", () => {
  const sim = app();
  sim.go("SignIn");
  sim.go("RecoveryCode");
  sim.tap();
  registerBackHandler(() => {});
  for (let press = 0; press < 5; press += 1) {
    sim.pressBack();
    assert.equal(sim.state.current, "RecoveryCode");
    assert.equal(sim.history.left, false);
    assert.equal(sim.history.index, 3);
  }
});

test("a reload starts at the start: the entries left from before are walked back over", () => {
  const first = app();
  first.go("SignIn");
  first.go("ForgotPin");
  const reloaded = createBrowserBack({ history: first.history, getState: () => startRouteState(), goBack() {}, previousState: phoneBackState, defer: (run) => run() });
  first.history.onPop = (event) => reloaded.onPopState(event);
  reloaded.sync();
  assert.equal(first.history.index, 0);
});

test("back twice quickly goes back two screens", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("WhoOwesYou");
  sim.go("WhenWillTheyPay");
  sim.pressBack();
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  assert.deepEqual(sim.state.params, SELL_DRAFT);
});

test("on-screen Back and phone back mixed stay in step", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("WhoOwesYou");
  sim.go("WhenWillTheyPay");
  sim.commit(backRoute); // on-screen Back
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

test("an open sheet or dialog closes first; the screen and its draft stay", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  let closed = 0;
  const unregister = registerBackHandler(() => { closed += 1; unregister(); });
  sim.pressBack();
  assert.equal(closed, 1);
  assert.equal(sim.state.current, "Sell");
  assert.deepEqual(sim.state.params, SELL_DRAFT);
  assert.equal(sim.history.index, 1, "the guard is back in place");
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
});

test("a dialog open on Home with nothing behind also closes first instead of leaving", () => {
  const sim = app();
  let closed = 0;
  const unregister = registerBackHandler(() => { closed += 1; unregister(); });
  sim.pressBack();
  assert.equal(closed, 1);
  assert.equal(sim.history.left, false);
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

test("while a save is running a back press does nothing", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("SplitPayment", { amountPesewas: 12500 });
  const release = holdBack();
  let closed = 0;
  registerBackHandler(() => { closed += 1; });
  sim.pressBack();
  sim.pressBack();
  assert.equal(sim.state.current, "SplitPayment");
  assert.equal(closed, 0, "not even a sheet closes during a save");
  assert.equal(sim.history.left, false);
  release();
  resetBrowserBack();
  const again = app(sim.state);
  again.pressBack();
  assert.equal(again.state.current, "Sell");
});

test("a non-Home screen with nothing behind (a tab opened first) goes to Home", () => {
  const sim = app();
  sim.commit(createRouteState("PeopleWhoOweYou"));
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

test("header Home / tab switch after a deep trip leaves no stale entry: one press leaves the app", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.go("WhoOwesYou");
  sim.commit(createRouteState("Sell")); // the Sell tab: a fresh stack
  sim.pressBack();
  assert.equal(sim.history.left, true);
});

test("after a saved sale, back does not return to the finished sale screen", () => {
  for (const result of ["SaleRecorded", "CreditSaved", "PaymentReceived", "ManualDebtSaved"]) {
    const sim = app();
    sim.go("Sell", SELL_DRAFT);
    sim.go("SplitPayment", { amountPesewas: 12500 });
    sim.go(result, { transaction: { id: "t1" } });
    assert.deepEqual(sim.state.history, [], `${result}: the finished sale is not in the stack`);
    sim.pressBack();
    assert.equal(sim.state.current, "Sell", result);
  }
});

test("drafts on 15, 16, 19, 27, 53 and 55 come back exactly after phone back", () => {
  const drafts = {
    Sell: SELL_DRAFT,
    SplitPayment: { amountPesewas: 12500, splitParts: [{ paymentMethod: "cash", amountPesewas: 5000 }] },
    ALittleAtATime: { amountPesewas: 12500, planDraft: { every: "week", amountPesewas: 2500 } },
    ManualDebtAmount: { amountText: "40", customer: { name: "Ama" } },
    ReviewAndPay: { amountPesewas: 1000, saleItems: [saleLine({ productId: productIdFor(1), name: "Rice", quantity: 2, unitPricePesewas: 500 })] }
  };
  drafts["SplitPayment (27)"] = { installmentSplit: true, debtId: "d1", splitParts: [{ paymentMethod: "momo", amountPesewas: 300 }] };
  for (const [key, params] of Object.entries(drafts)) {
    const route = key.split(" ")[0];
    const sim = app();
    sim.go(route, params);
    openDrawer(sim).close(); // the drawer's Settings row
    sim.go("SettingsProfitTools");
    sim.pressBack();
    assert.equal(sim.state.current, route, key);
    assert.deepEqual(sim.state.params, params, key);
  }
});

test("the collect sheet closes on back as its Close does: the screen it was opened on stays", () => {
  const sim = app();
  sim.go("CollectPayment", { debtId: "d1", customerName: "Ama" });
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  assert.deepEqual(sim.state.history, []);

  const owed = app();
  owed.go("PeopleWhoOweYou");
  owed.go("DebtorDetail", { customerName: "Ama" });
  owed.go("CollectPayment", { debtId: "d1", customerName: "Ama" });
  for (const expected of ["DebtorDetail", "PeopleWhoOweYou", "Sell"]) {
    owed.pressBack();
    assert.equal(owed.state.current, expected);
    assert.equal(owed.history.left, false);
  }
  const source = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  assert.match(source, /<CollectPayment\s+params=\{routeState\.params\}\s+onClose=\{navigateBack\}/);
});

test("browser Forward does nothing", () => {
  const sim = app();
  sim.go("Sell", SELL_DRAFT);
  sim.pressBack();
  assert.equal(sim.state.current, "Sell");
  sim.history.forward();
  assert.equal(sim.state.current, "Sell");
});

// ---- the real screens ------------------------------------------------------------------------------

// one_path_select_first (ITEM 27): a keypad sale is saved on 55 (saleItems [] and the amount), so the
// large-amount dialog and the held back of a 15 sale are on 55 now.
const KEYPAD_SALE = (amountPesewas) => ({ amountPesewas, saleItems: [] });

test("15 sale on 55: back with the large-amount dialog open closes it (Change amount) and saves nothing", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  const saves = [];
  const view = render({ type: ReviewAndPay, props: { params: KEYPAD_SALE(500000), onBack() {}, onNavigate() {}, onUpdateParams() {}, onSaveSale: async (sale) => { saves.push(sale); return {}; } } });
  findButton(view.tree, "Done").props.onClick();
  view.rerender();
  flushEffects(view);
  assert.ok([...walk(view.tree)].some((node) => node.props?.role === "alertdialog"), "dialog open");
  assert.equal(hasOpenSheet(), true);
  const sim = app(createRouteState("ReviewAndPay", KEYPAD_SALE(500000)));
  sim.pressBack();
  view.rerender();
  assert.ok(![...walk(view.tree)].some((node) => node.props?.role === "alertdialog"), "dialog closed");
  assert.equal(saves.length, 0, "a back press never confirms");
  assert.equal(sim.state.current, "ReviewAndPay");
  assert.match(textOf(view.tree), /(?<!GH)₵5,000\.00/, "the amount stays");
});

test("15 sale on 55: while the sale is saving, back is held; it is released after", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  let finish;
  const view = render({ type: ReviewAndPay, props: { params: KEYPAD_SALE(1000), onBack() {}, onNavigate() {}, onUpdateParams() {}, onSaveSale: () => new Promise((resolve) => { finish = resolve; }) } });
  const saving = findButton(view.tree, "Done").props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(backIsHeld(), true);
  finish({ id: "t1" });
  await saving;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(backIsHeld(), false);
});

test("supplier Pay sheet (46): back closes it like Cancel; held while the payment saves", () => {
  const source = readFileSync(new URL("../src/pos/SupplierScreens.jsx", import.meta.url), "utf8");
  const part = source.slice(source.indexOf("export function YouOweSuppliers"));
  assert.match(part, /useBackHandler\(Boolean\(selectedSupplier\), \(\) => setSelectedSupplier\(null\)\)/);
  assert.match(part, /useBackBlock\(saving\)/);
});

// rules_global.device_back_key point 10: a shop switch replaces the controller (App's key on PosApp). A real go()
// lands later, so here it waits for land().
function switchableShop() {
  const history = fakeHistory();
  const moves = [];
  const go = history.go.bind(history);
  history.go = (steps) => moves.push(steps);
  const land = () => { while (moves.length) go(moves.shift()); };
  const shop = () => {
    const sim = { state: startRouteState(), back: 0 };
    sim.controller = createBrowserBack({
      history,
      getState: () => sim.state,
      goBack: () => { sim.back += 1; sim.state = phoneBackState(sim.state); },
      previousState: phoneBackState,
      defer: (run) => run()
    });
    history.onPop = (event) => sim.controller.onPopState(event);
    sim.controller.sync();
    sim.leave = () => { history.onPop = null; sim.controller.dispose(); };
    return sim;
  };
  // A sheet opened by a tap and closed again: its controller's go(-1) is on the way.
  const moveOnItsWay = () => {
    const old = shop();
    history.tap();
    old.controller.noteTap();
    registerBackHandler(() => {})();
    assert.deepEqual(moves, [-1], "the old controller's move is on its way");
    return old;
  };
  return { history, moves, land, shop, moveOnItsWay };
}

test("a shop switch: the old controller's move reaching the new one is not a back press, and the app stays", () => {
  const { history, moves, land, shop, moveOnItsWay } = switchableShop();
  moveOnItsWay().leave();
  const next = shop();
  assert.deepEqual(moves, [-1], "the new controller sends no move of its own on top");
  land();
  assert.deepEqual([history.left, history.index, next.back, moves.length], [false, 0, 0, 0]);
});

test("a shop switch: a move that landed while no controller listened does not hold up the next one", () => {
  const { history, land, shop, moveOnItsWay } = switchableShop();
  moveOnItsWay().leave();
  land();
  const next = shop();
  history.tap();
  next.controller.noteTap();
  next.state = navigateState(next.state, "SellWithItems", {});
  next.state = navigateState(next.state, "NewItem", {});
  next.controller.sync();
  history.button();
  land();
  assert.equal(next.back, 1, "the phone's back still goes back one screen");
  assert.equal(history.left, false);
});

test("PosApp listens to popstate and uses the shared route helpers", () => {
  const source = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  assert.match(source, /addEventListener\("popstate"/);
  assert.match(source, /removeEventListener\("popstate"/);
  assert.match(source, /createBrowserBack\(/);
  assert.match(source, /navigateState\(/);
  assert.match(source, /phoneBackState/);
});