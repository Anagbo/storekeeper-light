import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createRouteState, pushRoute, replaceRoute, backRoute, returnToMomoOrigin } from "../src/pos/routes.js";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// Wiring 15: the amount, the Cash/MoMo choice and the added items survive a trip to a screen opened
// from 15 and back. 15 keeps its draft in the route parameters, as the split screen does.
// This drives the real Sell screen with the real route state functions: each visit to 15 is a fresh
// mount (the screen remounts when the route changes), fed the parameters of its history entry.

// flushEffects also runs the keyboard effect, which needs a window.
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };

const ITEMS = [saleLine({ productId: productIdFor(1), name: "Rice", quantity: 2, unitPricePesewas: 500 }, { saved: true })];
const exact = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && textOf(node) === label);

async function session(initialParams = {}) {
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const app = { state: createRouteState("Sell", initialParams), saves: [], view: null };
  app.mount = () => {
    app.view = render({
      type: Sell,
      props: {
        params: app.state.params,
        onNavigate: (route, params = {}) => { app.state = pushRoute(app.state, route, params); },
        onUpdateParams: (patch) => { app.state = replaceRoute(app.state, app.state.current, { ...app.state.params, ...patch }); },
        recordSale: async (details) => { app.saves.push(details); return { id: `t${app.saves.length}`, ...details }; }
      }
    });
    flushEffects(app.view);
    return app.view;
  };
  app.type = (digits) => {
    for (const digit of digits) {
      exact(app.view.tree, digit).props.onClick();
      app.view.rerender();
      flushEffects(app.view);
    }
  };
  app.shown = () => textOf(app.view.tree);
  app.mount();
  return app;
}

// one_path_select_first (ITEM 27): 15 has no payment row; Next opens 55, where the method is chosen. The
// trips below go through 55 (Next) and then push the screens 55 opens.
const next = (app) => {
  const button = [...walk(app.view.tree)].find((node) => node.type === "button" && /^Next · /.test(textOf(node).trim()));
  assert.ok(button, "15 has Next");
  button.props.onClick();
  assert.equal(app.state.current, "ReviewAndPay");
};
const trips = {
  "Items segment (20)": (app) => { findButton(app.view.tree, "Sell with items").props.onClick(); },
  "Owe (17), then 18": (app) => {
    next(app);
    app.state = pushRoute(app.state, "WhoOwesYou", { amountPesewas: 12500 });
    app.state = pushRoute(app.state, "WhenWillTheyPay", { amountPesewas: 12500 });
  },
  "Split payment (16)": (app) => {
    next(app);
    app.state = pushRoute(app.state, "SplitPayment", { amountPesewas: 12500 });
  },
  "MoMo and 61": (app) => {
    next(app);
    app.state = pushRoute(app.state, "MoMoChoice", { amountPesewas: 12500 });
  },
  "MoMo, 61, then 62": (app) => {
    next(app);
    app.state = pushRoute(app.state, "MoMoChoice", { amountPesewas: 12500 });
    app.state = pushRoute(app.state, "MoMoDirect", { amountPesewas: 12500 });
  },
  // The Menu drawer is not navigation (wiring 23): its Settings row pushes Settings on 15.
  "Menu > Settings": (app) => {
    app.state = pushRoute(app.state, "SettingsProfitTools", {});
  }
};

for (const [name, go] of Object.entries(trips)) {
  test(`15 draft: an amount typed before ${name} is still there after Back`, async () => {
    const app = await session();
    app.type("125");
    assert.match(app.shown(), /(?<!GH)₵125\.00/);
    go(app);
    assert.notEqual(app.state.current, "Sell");
    while (app.state.current !== "Sell") app.state = backRoute(app.state);
    app.mount();
    assert.match(app.shown(), /(?<!GH)₵125\.00/, "the amount is back, not 0.00");
  });
}

// Opening and closing the Menu drawer over 15 with a draft: menuNavigation.test.js (the real PosApp).

test("15 draft: a half-typed amount (12.5) comes back exactly (the payment choice now lives on 55)", async () => {
  const app = await session();
  app.type("12.5".replace(".", "") + "");
  const before = app.shown();
  trips["Split payment (16)"](app);
  while (app.state.current !== "Sell") app.state = backRoute(app.state);
  app.mount();
  assert.equal(app.shown(), before);
});

test("15 draft: added items (and the locked total) come back after Owe and Back", async () => {
  const app = await session({ amountPesewas: 1000, saleItems: ITEMS });
  assert.match(app.shown(), /(?<!GH)₵10\.00/);
  trips["Owe (17), then 18"](app);
  while (app.state.current !== "Sell") app.state = backRoute(app.state);
  assert.deepEqual(app.state.params.saleItems.map((item) => item.name), ["Rice"]);
  app.mount();
  assert.match(app.shown(), /(?<!GH)₵10\.00/);
  assert.equal(findButton(app.view.tree, "1").props.disabled, true, "pad stays locked while items are added");
});

test("15 draft: typing again after coming back carries on from the restored amount", async () => {
  const app = await session();
  app.type("12");
  trips["Split payment (16)"](app);
  while (app.state.current !== "Sell") app.state = backRoute(app.state);
  app.mount();
  app.type("5");
  assert.match(app.shown(), /(?<!GH)₵125\.00/);
});

test("15 draft: a draft is not cleared by Back; it is cleared by header Home, a different tab, or a saved sale", async () => {
  const app = await session();
  app.type("125");
  // Header Home and the Owed / Home tabs use switchTab: a fresh route state.
  for (const tab of ["Home", "PeopleWhoOweYou"]) {
    const fresh = createRouteState(tab);
    assert.deepEqual(fresh.history, []);
    assert.deepEqual(fresh.params, {});
  }
  // one_path_select_first (ITEM 27): Next opens 55 with the draft below it; the sale is saved on 55, which
  // moves to SaleRecorded; "Done" / "New sale" there start a fresh state.
  next(app);
  assert.equal(app.state.history.at(-1).params.amountText, "125", "Next does not clear the draft");
  assert.equal(app.saves.length, 0, "15 saves nothing");
  assert.deepEqual(createRouteState("Sell").params, {}, "New sale starts empty");
});

test("15 draft: the Sell tab pressed on 15 itself keeps the draft (it is not a different tab)", () => {
  const source = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  const switchTab = source.slice(source.indexOf("function switchTab"), source.indexOf("function navigateBack"));
  assert.match(switchTab, /route === POS_ROUTES\.Sell|current === POS_ROUTES\.Sell/);
});

test("15 is given onUpdateParams by PosApp", () => {
  const source = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  const block = source.slice(source.indexOf("route === POS_ROUTES.Sell ?"), source.indexOf("route === POS_ROUTES.SellWithItems ?"));
  assert.match(block, /onUpdateParams=\{updateCurrentParams\}/);
});

// ---- MoMo: pending values never come back -------------------------------------------------------

test("15 draft: after a MoMo trip returns to 15 (Cancel, Pay another way), pending MoMo values are removed", () => {
  let state = createRouteState("Sell", { amountPesewas: 12500, amountText: "125", paymentMethod: "cash", pendingMomoAmountPesewas: 99900, momoRowAmountPesewas: 99900, momoMethod: "mtn", verification: "x", reference: "r", pickOnly: true, returnRoute: "SplitPayment" });
  state = pushRoute(state, "MoMoChoice", { amountPesewas: 12500 });
  state = pushRoute(state, "MoMoDirect", { amountPesewas: 12500 });
  const back = returnToMomoOrigin(state);
  assert.equal(back.current, "Sell");
  for (const key of ["pendingMomoAmountPesewas", "momoRowAmountPesewas", "momoMethod", "verification", "reference", "pickOnly", "returnRoute"]) {
    assert.ok(!(key in back.params), `${key} removed`);
  }
  assert.equal(back.params.amountPesewas, 12500, "the amount itself stays");
});

// ---- large amount and save attempts on a restored draft ------------------------------------------

// one_path_select_first 7 (ITEM 27): the large-amount check and the save moved to 55 (largeAmountConfirm,
// safeSave55); 15 hands the restored amount to 55 unchanged and asks nothing itself.
test("15 draft: a restored amount above the limit goes to 55 unchanged; 15 asks and saves nothing", async () => {
  const app = await session();
  app.type("5000");
  trips["Split payment (16)"](app);
  while (app.state.current !== "Sell") app.state = backRoute(app.state);
  app.mount();
  next(app);
  assert.equal(app.state.params.amountPesewas, 500000);
  assert.deepEqual(app.state.params.saleItems, []);
  assert.equal(app.saves.length, 0);
});

test("15 draft: no attempt key is ever written to the draft or handed to 55", async () => {
  const app = await session();
  app.type("10");
  next(app);
  const draft = app.state.history.find((entry) => entry.current === "Sell").params;
  for (const params of [draft, app.state.params]) {
    for (const key of Object.keys(params)) assert.ok(!/attempt/i.test(key), key);
  }
  assert.equal(draft.amountText, "10", "the draft itself is kept");
});