import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { POS_ROUTES, returnToMomoOrigin } from "../src/pos/routes.js";
import { posText } from "../src/pos/i18n.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// ITEM 25 (rules_global.one_path_select_first part 4, SAVE SAFETY), before select first: the save on 55
// and D9 records CASH ONLY and refuses any other choice; Enter on D9 calls the save only with Cash; the
// “not sure it saved” notice with Try again shows on 55 and D9 as on 15; a second tap in the same frame
// never starts a second save; returnToMomoOrigin strips the pending MoMo values for origin 55 (and D9).
// For users nothing else changes: MoMo, Owe and Split still navigate.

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
  await createProduct({ name: "Cabbage", pricePesewas: 200 });
});

const unknownError = () => Object.assign(new Error("unknown"), { name: "SaveOutcomeUnknownError" });
const quietly = async (run) => {
  const original = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = original; }
};
const turn = () => new Promise((resolve) => setImmediate(resolve));
async function settle(view, rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await turn();
    view.rerender();
    flushEffects(view);
  }
}
const button = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && ((node.props?.["aria-label"] ?? textOf(node).trim()) === label || textOf(node).trim() === label));
const cart = () => [saleLine({ productId: productIdFor(1), name: "Rice", unitPricePesewas: 1200 })];
const NOTICE = posText("save.outcomeUnknown");

// A fake writer that behaves like the real ones (D11): the same attempt key records once.
function fakeWriter({ unknownFirst = false } = {}) {
  const saved = new Map();
  const calls = [];
  return {
    saved,
    calls,
    async onSaveSale(details) {
      calls.push(details);
      if (!saved.has(details.attemptId)) saved.set(details.attemptId, details);
      if (unknownFirst && calls.length === 1) throw unknownError();
    }
  };
}

// ---- the hook: Cash only -------------------------------------------------------------------

test("useItemsSaleSave: the save records Cash only; any other choice saves nothing", async () => {
  const { useItemsSaleSave } = await loadJsx("src/pos/useItemsSaleSave.js");
  for (const choice of ["cash", "momo", "owe", "split", "credit"]) {
    const writer = fakeWriter();
    const navigations = [];
    let hook = null;
    function Probe(props) { hook = useItemsSaleSave(props); return null; }
    const view = render({ type: Probe, props: { params: {}, saleItems: cart(), totalPesewas: 1200, onNavigate: (route) => navigations.push(route), onUpdateParams() {}, onSaveSale: writer.onSaveSale } });
    // Any choice but Cash, and a stray value, must never be saved as a sale by this save.
    if (choice !== "cash") hook.choosePayment(choice);
    view.rerender();
    await hook.saveSale();
    await settle(view, 2);
    // ITEM 26: every choice only selects (nothing navigates on the tap).
    assert.equal(navigations.length, 0, `${choice}: the tap navigates nowhere`);
    if (choice === "credit") {
      // A stray value is ignored: the choice stays Cash, and the save is a cash sale.
      assert.equal(hook.paymentMethod, "cash");
      assert.equal(writer.calls[0].cashReceivedPesewas, 1200);
    } else if (choice === "cash") {
      assert.equal(writer.calls.length, 1, "one save");
      assert.equal(writer.calls[0].cashReceivedPesewas, 1200, "recorded as cash");
      assert.equal(writer.calls[0].momoReceivedPesewas, 0, "never as MoMo");
    } else {
      assert.equal(writer.calls.length, 0, `${choice}: nothing is saved`);
    }
  }
});

// ---- 55 Review and pay -----------------------------------------------------------------------
// layout_v2 point 8 step a: 55 keeps its choice in the sale-draft store (of the bundle that drew it); each test
// draws a new sale, so it starts with an empty store, as after a save.
beforeEach(() => globalThis.__posSaleDraft?.reset?.());

test("55: each of the four choices then the bottom button never records the wrong method", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  for (const [tile, route] of [["Cash", null], ["MoMo", "MoMoChoice"], ["Owe", "WhoOwesYou"], [posText("review.split"), "SplitPayment"]]) {
    const writer = fakeWriter();
    const navigations = [];
    const view = render({ type: ReviewAndPay, props: { params: { saleItems: cart() }, onSaveSale: writer.onSaveSale, onBack() {}, onNavigate: (to) => navigations.push(to), onUpdateParams() {} } });
    await settle(view, 2);
    button(view.tree, tile).props.onClick();
    await settle(view, 2);
    assert.deepEqual(navigations, [], `${tile}: the tap only selects`);
    button(view.tree, route ? "Next" : "Done").props.onClick();
    await settle(view, 2);
    if (route) {
      assert.deepEqual(navigations, [route], `${tile}: Next opens ${route}`);
      assert.equal(writer.calls.length, 0, `${tile}: nothing saved`);
    } else {
      assert.equal(writer.calls.length, 1);
      assert.equal(writer.calls[0].cashReceivedPesewas, 1200, "Done records cash");
      assert.equal(writer.calls[0].momoReceivedPesewas, 0);
    }
  }
});

test("55: two taps on Done in the same frame start one save", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  const writer = fakeWriter();
  const view = render({ type: ReviewAndPay, props: { params: { saleItems: cart() }, onSaveSale: writer.onSaveSale, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
  await settle(view, 2);
  const done = button(view.tree, "Done");
  done.props.onClick();
  done.props.onClick();
  await settle(view, 2);
  assert.equal(writer.calls.length, 1);
  assert.equal(writer.saved.size, 1);
});

test("55: an unknown outcome shows the notice; Try again reuses the key and records once", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  const writer = fakeWriter({ unknownFirst: true });
  const view = render({ type: ReviewAndPay, props: { params: { saleItems: cart() }, onSaveSale: writer.onSaveSale, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
  await settle(view, 2);
  await quietly(async () => {
    button(view.tree, "Done").props.onClick();
    await settle(view, 3);
  });
  assert.ok(textOf(view.tree).includes(NOTICE), "the notice shows");
  assert.doesNotMatch(textOf(view.tree), /not recorded\./);
  button(view.tree, posText("save.tryAgain")).props.onClick();
  await settle(view, 3);
  assert.equal(writer.calls.length, 2);
  assert.equal(writer.calls[1].attemptId, writer.calls[0].attemptId, "Try again reuses the key");
  assert.equal(writer.saved.size, 1, "recorded once");
  assert.ok(!textOf(view.tree).includes(NOTICE), "the notice is gone after the save");
});

// ---- D9 (wide 20 and 55) ---------------------------------------------------------------------

function installKeyWindow() {
  const listeners = {};
  globalThis.window = {
    __listeners: listeners,
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    removeEventListener(type, listener) { listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener); }
  };
  return () => {
    let prevented = false;
    for (const listener of listeners.keydown ?? []) listener({ key: "Enter", target: null, preventDefault() { prevented = true; }, stopPropagation() {} });
    return prevented;
  };
}

test("D9: an unknown outcome shows the notice; Try again reuses the key and records once; Enter saves once", async () => {
  const realWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const pressEnter = installKeyWindow();
  try {
    const { default: SellWithItemsWide } = await loadJsx("src/pos/SellWithItemsWide.jsx");
    const writer = fakeWriter({ unknownFirst: true });
    const view = render({ type: SellWithItemsWide, props: { params: { saleItems: cart() }, layout: { mode: "wide", wide: true }, onBack() {}, onOtherAmount() {}, onNavigate() {}, onUpdateParams() {}, onSaveSale: writer.onSaveSale } });
    await settle(view);
    await quietly(async () => {
      assert.equal(pressEnter(), true, "Enter is Done with Cash");
      pressEnter();
      await settle(view, 3);
    });
    assert.equal(writer.calls.length, 1, "two Enters in the same frame start one save");
    assert.ok(textOf(view.tree).includes(NOTICE), "the notice shows on D9");
    button(view.tree, posText("save.tryAgain")).props.onClick();
    await settle(view, 3);
    assert.equal(writer.calls.length, 2);
    assert.equal(writer.calls[1].attemptId, writer.calls[0].attemptId, "Try again reuses the key");
    assert.equal(writer.saved.size, 1, "recorded once");
    assert.equal(writer.calls[1].cashReceivedPesewas, 1200);
  } finally {
    if (realWindow) Object.defineProperty(globalThis, "window", realWindow);
    else delete globalThis.window;
  }
});

const pressKey = (key) => {
  let prevented = false;
  for (const listener of window.__listeners.keydown ?? []) listener({ key, target: null, preventDefault() { prevented = true; }, stopPropagation() {} });
  return prevented;
};

async function d9WithCabbage() {
  const app = await openPosApp({ width: 1280 });
  after(() => app.restoreConsole());
  await app.sellByAmount();
  await app.tap(/^(Sell with items|Items, \d+ added)$/);
  await app.tap(/^CCabbage/);
  await app.tap(/^Add 1/);
  assert.equal(app.route, "SellWithItems");
  return app;
}

for (const [tile, route] of [["MoMo", "MoMoChoice"], ["Owe", "WhoOwesYou"], ["Split payment", "SplitPayment"]]) {
  test(`D9 Enter with ${tile}: Enter follows the bottom button (Next opens ${route}), saves nothing; back on D9 with Cash Enter saves one cash sale`, async () => {
    const app = await d9WithCabbage();
    await app.tap(tile);
    assert.equal(app.route, "SellWithItems", "the tile only selects");
    assert.equal(pressKey("Enter"), true);
    await app.settle();
    assert.equal(app.route, route);
    pressKey("Enter");
    await app.settle();
    assert.equal(await db.transactions.count(), 0, `${tile}: nothing recorded`);
    assert.notEqual(app.route, "SaleRecorded");
    await app.phoneBack();
    assert.equal(app.route, "SellWithItems");
    assert.ok(app.button(tile).props["aria-pressed"], `${tile} still selected`);
    await app.tap("Cash");
    assert.equal(pressKey("Enter"), true);
    await app.settle();
    assert.equal(app.route, "SaleRecorded");
    const rows = await db.transactions.toArray();
    assert.equal(rows.length, 1, "one sale");
    assert.equal(rows[0].payment_method, "cash", "recorded as cash");
    app.unmount();
  });
}

test("D9 Enter with Cash saves once; leaving the receipt and coming back to Sell starts empty, no second sale", async () => {
  const app = await d9WithCabbage();
  assert.equal(pressKey("Enter"), true);
  assert.equal(pressKey("Enter"), true);
  await app.settle();
  assert.equal(app.route, "SaleRecorded");
  await app.phoneBack();
  // layout_v2 point 2: the receipt's back lands on Sell (D9); toSell taps nothing there (the sidebar's Sell row
  // would push the keypad over it).
  await app.toSell();
  assert.equal(app.route, "SellWithItems");
  assert.ok(!(app.params.saleItems?.length > 0), "the next sale starts empty");
  assert.equal(pressKey("Enter"), false, "an empty sale: Enter does nothing");
  await app.settle();
  assert.equal(await db.transactions.count(), 1, "still one sale");
  app.unmount();
});

// ---- returnToMomoOrigin -------------------------------------------------------------------------

test("returnToMomoOrigin strips the pending MoMo values for origin 55 and D9, as for 15", () => {
  const pending = { pendingMomoAmountPesewas: 500, momoRowAmountPesewas: 500, momoMethod: "direct", verification: "x", reference: "r", pickOnly: true, returnRoute: "X", confirmAtDone: true };
  for (const origin of [POS_ROUTES.Sell, POS_ROUTES.ReviewAndPay, POS_ROUTES.SellWithItems]) {
    const state = {
      current: "MoMoPayment",
      params: {},
      history: [
        { current: POS_ROUTES.Home, params: {} },
        { current: origin, params: { saleItems: cart(), amountPesewas: 1200, ...pending } },
        { current: "MoMoChoice", params: {} }
      ]
    };
    const back = returnToMomoOrigin(state);
    assert.equal(back.current, origin);
    assert.deepEqual(Object.keys(back.params).sort(), ["amountPesewas", "saleItems"], `${origin}: only the sale is kept`);
  }
});
