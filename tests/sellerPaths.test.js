import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { findButton, findComponent, flushEffects, loadJsx, render, setLiveQuery, textOf } from "./helpers/renderJsx.js";
import { waitFor } from "./helpers/waitFor.js";

// Shared phone: every screen that records a sale or a payment asks "Who is selling?" (87) first when
// nobody is chosen, saves what was on the screen once a person is chosen, and records nothing when 87
// is closed. A phone that is not shared saves at once and never asks. Sell (15) is in
// sellShared.test.js; what the writers stamp is in soldBy.test.js.
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
const DEBT = { id: "d1", customerId: "cust-1", amountPesewas: 1000, customerName: "Ama", status: "unpaid" };
let app;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellerPathsEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await app.startShops();
  app.resetSellerListMemory();
  app.resetSellingAs();
});
const unsettled = [];
afterEach(() => {
  setLiveQuery(null);
  app.resetSellingAs();
  for (const settle of unsettled.splice(0)) settle();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
async function settle(view, rounds = 3) {
  for (let index = 0; index < rounds; index += 1) {
    await tick();
    view.rerender();
  }
}
const share = () => app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [KOFI] });
const choose = () => app.chooseSeller(KOFI, app.currentShopId());
const tap = (view, label, options) => {
  const button = findButton(view.tree, label, options);
  assert.ok(button, `a ${label} button`);
  button.props.onClick();
};
const noop = () => {};
const saleParams = { amountPesewas: 1000, saleItems: [] };
const person = { name: "Ama", totalDebtPesewas: 0 };
const splitDone = (parts) => (view) => findComponent(view.tree, "SplitPayment").props.onDone(parts);
const CASH = [{ paymentMethod: "cash", amountPesewas: 1000 }];

// Each path: the screen, and the tap that records. `saved` is pushed to by the screen's save.
const PATHS = [
  { name: "55 review and pay, Done (also wide 20 and 55)", element: (save) => ({ type: app.ReviewAndPay, props: { params: { amountPesewas: 1000, saleItems: [{ productId: null, name: "Other amount", subtitle: "From Sell", quantityMilli: 1000, unit: "piece", unitPricePesewas: 1000, totalPesewas: 1000 }] }, onSaveSale: save, onBack: noop, onNavigate: noop, onUpdateParams: noop } }), record: (view) => tap(view, "Done") },
  { name: "16 split sale, Done (cash)", element: (save) => ({ type: app.SaleSplitPayment, props: { params: saleParams, onSaveSale: save, onBack: noop, onNavigate: noop } }), record: splitDone(CASH) },
  { name: "16 split sale, Done (cash and Owe)", element: (save) => ({ type: app.SaleSplitPayment, props: { params: { ...saleParams, customer: person }, onSaveSale: save, onBack: noop, onNavigate: noop } }), record: splitDone([{ paymentMethod: "cash", amountPesewas: 400 }, { paymentMethod: "owe", amountPesewas: 600 }]) },
  { name: "18 Owe sale, Save", element: (save) => ({ type: app.CreditScreens, props: { route: "WhenWillTheyPay", params: { ...saleParams, customer: person }, onSaveCredit: save, onBack: noop, onNavigate: noop, onReturnToSplit: noop } }), record: (view) => tap(view, "Save · Ama", { substring: true }) },
  { name: "19 installment sale or add-on, Save plan", element: (save) => ({ type: app.CreditScreens, props: { route: "ALittleAtATime", params: { amountPesewas: 10000, customer: person, installmentAmount: "20", frequency: "weekly" }, onSaveCredit: save, onBack: noop, onNavigate: noop, onReturnToSplit: noop } }), record: (view) => tap(view, "Save plan") },
  { name: "19 debt added by hand with money today, Save plan", element: (save) => ({ type: app.CreditScreens, props: { route: "ALittleAtATime", params: { manualDebt: true, amountPesewas: 10000, customer: person, installmentAmount: "20", frequency: "weekly", startToday: true }, onSaveCredit: save, onBack: noop, onNavigate: noop, onReturnToSplit: noop } }), record: (view) => tap(view, "Save plan") },
  { name: "25 debt payment, Received", debt: true, element: (save) => ({ type: app.CollectPayment, props: { params: { debtId: "d1" }, onRecordCollection: save, onClose: noop, onNavigate: noop, onUpdateParams: noop } }), record: (view) => tap(view, "Received") },
  { name: "26 part payment, Received", debt: true, element: (save) => ({ type: app.CollectPayPart, props: { params: { debtId: "d1", amount: "5" }, onRecordCollection: save, onBack: noop, onNavigate: noop, onUpdateParams: noop } }), record: (view) => tap(view, "Received") },
  { name: "27 split debt payment, Done", debt: true, element: (save) => ({ type: app.CollectSplitPayment, props: { params: { debtId: "d1", amount: "10.00" }, onRecordCollection: save, onBack: noop, onNavigate: noop, onUpdateParams: noop } }), record: splitDone(CASH) },
  { name: "62 MoMo sale, Received", momo: true, element: (save) => ({ type: app.MoMoDirect, props: { params: saleParams, onConfirm: save, onBack: noop, onPick: noop, onSetUpNumber: noop } }), record: (view) => tap(view, "Received") },
  { name: "62 MoMo debt payment, Received", momo: true, element: (save) => ({ type: app.MoMoDirect, props: { params: { debtId: "d1", amountPesewas: 500 }, onConfirm: save, onBack: noop, onPick: noop, onSetUpNumber: noop } }), record: (view) => tap(view, "Received") }
];

async function open(path) {
  if (path.momo) await app.saveReceivingNumber({ enabled: true, number: "0241234567", network: "MTN" });
  if (path.debt) setLiveQuery(([debtId]) => (debtId === "d1" ? DEBT : undefined));
  const saved = [];
  // Never settles: the screen is replaced after a real save.
  // Pending while the test runs (the screen is replaced after a real save); settled in afterEach so the screen's
  // 15 s "checking" timer (useSaveAttempt) is cleared and does not hold the file open.
  const view = render(path.element((...args) => { saved.push(args); return new Promise((resolve) => unsettled.push(resolve)); }));
  if (path.momo) {
    flushEffects(view, { tracked: true });
    await settle(view);
  }
  return { view, saved };
}

for (const path of PATHS) {
  test(`${path.name}: shared with nobody chosen asks first, then saves once`, async () => {
    await share();
    const { view, saved } = await open(path);
    path.record(view);
    await settle(view);
    assert.equal(saved.length, 0, "nothing is recorded before the question");
    assert.equal(app.getSellingAs().asking, true, "87 asks");
    assert.doesNotMatch(textOf(view.tree), /Saving/, "the screen is not busy behind 87");
    app.closeWhoIsSelling();
    await settle(view);
    assert.equal(saved.length, 0, "Close records nothing");
    path.record(view);
    assert.equal(app.getSellingAs().asking, true, "the same tap asks again");
    choose();
    await settle(view);
    assert.equal(saved.length, 1, "the save goes on by itself");
  });

  test(`${path.name}: switch on but nobody on the list saves at once as the signed-in account and never asks`, async () => {
    await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [] });
    const { view, saved } = await open(path);
    path.record(view);
    await settle(view);
    assert.equal(saved.length, 1);
    assert.equal(app.getSellingAs().asking, false);
  });

  test(`${path.name}: a phone that is not shared saves at once and never asks`, async () => {
    const { view, saved } = await open(path);
    path.record(view);
    await settle(view);
    assert.equal(saved.length, 1);
    assert.equal(app.getSellingAs().asking, false);
  });
}

const NO_PIN = { ...KOFI, pinSet: false, salt: null, hash: null, pinVersion: 0 };

test("sharedActive: the switch is on and at least one person is listed", () => {
  assert.equal(app.sharedActive({ shared: true, sellers: [KOFI] }), true);
  assert.equal(app.sharedActive({ shared: true, sellers: [] }), false);
  assert.equal(app.sharedActive({ shared: false, sellers: [KOFI] }), false);
  assert.equal(app.sharedActive(null), false);
});

test("an empty list: no question, no chip state, and the sale carries no soldBy", async () => {
  await share();
  choose();
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [] });
  assert.equal(app.isSharedPhone(app.currentShopId()), false);
  assert.equal(app.getSellingAs().seller, null, "the chosen person is let go with the list");
  assert.equal(app.askSellerFirst(noop), false, "the gate never asks");
  assert.equal(app.getSellingAs().asking, false);
  await app.recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 1000, momoReceivedPesewas: 0, saleItems: [], parts: [{ paymentMethod: "cash", amountPesewas: 1000 }] });
  const sales = await app.currentShopDatabase().transactions.toArray();
  assert.equal(sales.length, 1);
  assert.equal(sales[0].soldBy, undefined);
});

test("people on the list but nobody with a seller PIN: the question stays", async () => {
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [NO_PIN] });
  assert.equal(app.isSharedPhone(app.currentShopId()), true);
  assert.equal(app.askSellerFirst(noop), true);
  assert.equal(app.getSellingAs().asking, true);
  assert.equal(app.sellerListOf(app.currentShopId()).sellers.some((seller) => seller.pinSet), false);
});

test("one person with a PIN brings the question and the chip back", async () => {
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [] });
  assert.equal(app.askSellerFirst(noop), false);
  await share();
  assert.equal(app.askSellerFirst(noop), true, "the question is back");
  choose();
  assert.equal(app.chosenSeller(app.currentShopId())?.userId, KOFI.userId, "someone is chosen again, so the chip shows");
});

test("a list that empties while a sale waits on 87 lets the sale finish as the signed-in account", async () => {
  await share();
  const { view, saved } = await open(PATHS[0]);
  PATHS[0].record(view);
  assert.equal(app.getSellingAs().asking, true);
  assert.equal(saved.length, 0);
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [] });
  await settle(view);
  assert.equal(app.getSellingAs().asking, false, "87 is gone");
  assert.equal(saved.length, 1, "the waiting sale went on");
});

test("the saved content is the sale that was on the screen, as on a phone that is not shared", async () => {
  const content = async () => {
    const { view, saved } = await open(PATHS[1]);
    PATHS[1].record(view);
    if (app.getSellingAs().asking) choose();
    await settle(view);
    const { attemptId: _attemptId, ...details } = saved[0][0];
    return details;
  };
  const plain = await content();
  await share();
  assert.deepEqual(await content(), plain);
});

test("after the 5-minute lock the next payment asks again", async () => {
  await share();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    choose();
    mock.timers.tick(app.IDLE_LOCK_MS);
    assert.equal(app.getSellingAs().seller, null);
    app.closeWhoIsSelling();
  } finally {
    mock.timers.reset();
  }
  const { view, saved } = await open(PATHS[1]);
  PATHS[1].record(view);
  assert.equal(saved.length, 0);
  assert.equal(app.getSellingAs().asking, true);
});

test("a debt added by hand with nothing paid records no seller's record and does not ask", async () => {
  await share();
  for (const [route, extra, label] of [["WhenWillTheyPay", {}, "Save · Ama"], ["ALittleAtATime", { installmentAmount: "20", frequency: "weekly" }, "Save plan"]]) {
    const { view, saved } = await open({ element: (save) => ({ type: app.CreditScreens, props: { route, params: { manualDebt: true, amountPesewas: 10000, customer: person, ...extra }, onSaveCredit: save, onBack: noop, onNavigate: noop, onReturnToSplit: noop } }) });
    tap(view, label, { substring: true });
    await settle(view);
    assert.equal(saved.length, 1, route);
    assert.equal(app.getSellingAs().asking, false, route);
  }
});

// 62, a save that goes through but loses its result: Received again must return that first
// save. The real screen and the real writer; only the lost result is faked.
async function lostResultOn62() {
  const attempts = [];
  let finished = 0;
  await app.saveReceivingNumber({ enabled: true, number: "0241234567", network: "MTN" });
  const onConfirm = async (details) => {
    attempts.push(details.attemptId);
    await app.recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 0, momoReceivedPesewas: 1000, saleItems: [], parts: [{ paymentMethod: "momo", amountPesewas: 1000, verification: "merchant_confirmed" }], attemptId: details.attemptId });
    if (attempts.length === 1) throw Object.assign(new Error("unknown"), { name: "SaveOutcomeUnknownError" });
    finished += 1;
  };
  const view = render({ type: app.MoMoDirect, props: { params: saleParams, onConfirm, onBack: noop, onPick: noop, onSetUpNumber: noop } });
  flushEffects(view, { tracked: true });
  const ready = () => { view.rerender(); return !findButton(view.tree, "Received").props.disabled; };
  await waitFor(ready, "Received is on");
  return {
    attempts,
    tapReceived: () => tap(view, "Received"),
    unknownShown: () => waitFor(() => ready() && /We could not confirm that this was saved/.test(textOf(view.tree)), "the unknown-result text"),
    retried: () => waitFor(() => finished === 1, "the retry is saved"),
    sales: () => app.currentShopDatabase().transactions.toArray()
  };
}

async function loseResult(screen) {
  const original = console.error;
  console.error = noop;
  try {
    await screen.unknownShown();
  } finally {
    console.error = original;
  }
}

async function assertRecordedOnce(screen, soldBy) {
  await screen.retried();
  assert.equal(screen.attempts.length, 2);
  assert.equal(screen.attempts[1], screen.attempts[0], "the same attempt key");
  const sales = await screen.sales();
  assert.equal(sales.length, 1, "recorded once");
  assert.equal(sales[0].soldBy, soldBy);
}

test("62 unknown result, phone not shared: Received again records once and never asks", async () => {
  const screen = await lostResultOn62();
  screen.tapReceived();
  await loseResult(screen);
  screen.tapReceived();
  assert.equal(app.getSellingAs().asking, false);
  await assertRecordedOnce(screen, undefined);
});

test("62 unknown result, shared phone with a seller chosen: Received again records once", async () => {
  await share();
  choose();
  const screen = await lostResultOn62();
  screen.tapReceived();
  await loseResult(screen);
  screen.tapReceived();
  assert.equal(app.getSellingAs().asking, false);
  await assertRecordedOnce(screen, KOFI.userId);
});

test("62 unknown result, shared phone with nobody chosen: 87 opens before the save and before the retry, still recorded once", async () => {
  const AMA = { ...KOFI, userId: "c4", name: "Ama" };
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [KOFI, AMA] });
  const screen = await lostResultOn62();
  screen.tapReceived();
  assert.equal(app.getSellingAs().asking, true, "87 asks first");
  assert.equal(screen.attempts.length, 0);
  choose();
  await loseResult(screen);
  // The 5-minute lock while 62 still shows the unknown result: nobody is chosen any more.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    app.noteActivity();
    mock.timers.tick(app.IDLE_LOCK_MS);
  } finally {
    mock.timers.reset();
  }
  assert.equal(app.getSellingAs().seller, null);
  app.closeWhoIsSelling();
  screen.tapReceived();
  assert.equal(app.getSellingAs().asking, true, "87 asks again before the retry");
  assert.equal(screen.attempts.length, 1, "nothing is saved behind 87");
  // Someone else answers: the first save stands, under the person who made it.
  app.chooseSeller(AMA, app.currentShopId());
  await assertRecordedOnce(screen, KOFI.userId);
});

test("62 as a pick or a confirm step records nothing there and does not ask", async () => {
  await share();
  for (const extra of [{ pickOnly: true }, { confirmFor: "sale16" }]) {
    const picked = [];
    const { view, saved } = await open({ momo: true, element: (save) => ({ type: app.MoMoDirect, props: { params: { ...saleParams, ...extra }, onConfirm: save, onPick: (details) => picked.push(details), onBack: noop, onSetUpNumber: noop } }) });
    tap(view, "Received");
    await settle(view);
    assert.equal(picked.length, 1);
    assert.equal(saved.length, 0);
    assert.equal(app.getSellingAs().asking, false);
  }
});
