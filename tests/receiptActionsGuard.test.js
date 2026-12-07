import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { findButton, flushEffects, loadJsx, render, setLiveQuery, textOf } from "./helpers/renderJsx.js";

// Receipt guard: every screen that offers receipt actions keeps Send receipt (or Receipt for … on 29/43)
// and Copy receipt, and the text they hand over keeps the amount and the full currency form "GH₵"
// (shared form). Screens: 30 Sale recorded, 31 Saved as credit, Add debt saved, 28 Payment received,
// 29 Debtor detail (on time) and 43 Debtor detail (late). Rendered checks only.

const ON = { VITE_ENABLE_POS_RECEIPTS: "true" };
const PHONE = "0241234567";

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const realWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  setLiveQuery(null);
  Object.defineProperty(globalThis, "navigator", realNavigator);
  if (realWindow) Object.defineProperty(globalThis, "window", realWindow);
  else delete globalThis.window;
});
function setNavigator() {
  const calls = { share: [], copy: [] };
  Object.defineProperty(globalThis, "navigator", {
    value: {
      onLine: true, userAgent: "Mozilla/5.0 (Linux; Android 13) Mobile",
      share: async (data) => { calls.share.push(data.text); },
      clipboard: { writeText: async (text) => { calls.copy.push(text); } }
    },
    configurable: true
  });
  const win = new EventTarget();
  win.open = () => {};
  win.location = { set href(_value) {} };
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  return calls;
}

const dayOffset = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function withLive(query, build) {
  setLiveQuery(query);
  try {
    const view = render(build());
    flushEffects(view);
    return view;
  } finally {
    setLiveQuery(null);
  }
}

const SCREENS = [
  {
    name: "30 Sale recorded", send: "Send receipt", amount: "8.00",
    async show() {
      const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx", ON);
      const transaction = { id: "sale-1", amountPesewas: 800, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0, createdAt: Date.now(), items_json: "[]" };
      const view = render({ type: SaleRecorded, props: { transaction, shopName: "Shop", onDone() {}, onNewSale() {} } });
      flushEffects(view);
      return view;
    }
  },
  {
    name: "31 Saved as credit", send: "Send receipt", amount: "25.00",
    async show() {
      const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx", ON);
      const creditResult = {
        customerId: "c1", customerName: "Ama", phone: PHONE, debtId: "d1",
        amountPesewas: 2500, addedDebtPesewas: 2500, previousDebtPesewas: 0, totalDebtPesewas: 2500,
        initialPaymentPesewas: 0, initialPaymentParts: [], debtAfter: { isInstallmentPlan: false },
        saleTransaction: { createdAt: Date.now() }
      };
      return withLive(() => null, () => ({ type: CreditScreens, props: { route: "CreditSaved", params: { customer: { id: "c1", name: "Ama", phone: PHONE }, creditResult }, onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }));
    }
  },
  {
    name: "Add debt saved", send: "Send receipt", amount: "25.00",
    async show() {
      const { ManualDebtSaved } = await loadJsx("src/pos/ManualDebtScreens.jsx", ON);
      return withLive(() => null, () => ({ type: ManualDebtSaved, props: { params: { customer: { id: "c1", name: "Ama", phone: PHONE }, amountPesewas: 2500, note: "Rice" }, onDone() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }));
    }
  },
  {
    name: "28 Payment received", send: "Send receipt", amount: "12.50",
    async show() {
      const { PaymentReceived } = await loadJsx("src/pos/DebtCollection.jsx", ON);
      const params = {
        collectionId: "col-1", debtId: "d1", customerId: "c1", customerName: "Ama", phone: PHONE,
        amountPesewas: 1250, remainingPesewas: 875, createdAt: Date.now(), undoExpiresAt: Date.now() - 1000,
        parts: [{ paymentMethod: "cash", amountPesewas: 500 }, { paymentMethod: "momo", amountPesewas: 750 }],
        debtAfter: { isInstallmentPlan: false }
      };
      return withLive(() => null, () => ({ type: PaymentReceived, props: { params, onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }));
    }
  },
  ...[["29 Debtor detail (on time)", 7], ["43 Debtor detail (late)", -3]].map(([name, days]) => ({
    name, send: "Receipt", amount: "30.00",
    async show() {
      const { DebtorDetail } = await loadJsx("src/pos/DebtCollection.jsx", ON);
      const debt = { id: "d1", customerId: "c1", customerName: "Ama", amountPesewas: 8000, status: "unpaid", isInstallmentPlan: false, dueDate: dayOffset(days) };
      const payment = { id: "collection-c1", type: "payment", timestamp: Date.now() - 3_600_000, amountPesewas: 3000, collectionParts: [{ method: "Cash", amountPesewas: 3000 }] };
      const data = { name: "Ama", customerId: "c1", phone: "+233241234567", ghanaCardNumber: "", balancePesewas: 8000, debt, unpaidDebts: [debt], unpaidDebtCount: 1, lastReminderAt: 0, history: [payment] };
      return withLive(([debtId]) => (debtId === "d1" ? data : undefined), () => ({ type: DebtorDetail, props: { params: { debtId: "d1", customerName: "Ama" }, onBack() {}, onNavigate() {}, onCollect() {}, shopName: "Shop" } }));
    }
  }))
];

// The owner's two live cases (10 Dec 2026): a plain cash sale with no customer (30) and a credit sale for
// a customer with no phone saved (31). Today the ONLY condition for Send receipt and Copy receipt on
// both screens is the build flag VITE_ENABLE_POS_RECEIPTS === "true" (src/config/features.js,
// isReceiptTemplatesEnabled in src/pos/receiptTemplates.js; SaleRecorded.jsx `receiptsOn &&`,
// CreditScreens.jsx `receiptsOn && receiptText &&`). No customer or phone is needed.
const OWNER_CASES = [
  {
    name: "30 Sale recorded, plain cash sale, no customer", amount: "8.00",
    async show(env) {
      const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx", env);
      const transaction = { id: "sale-2", amountPesewas: 800, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0, createdAt: Date.now(), items_json: "[]" };
      const view = render({ type: SaleRecorded, props: { transaction, shopName: "Shop", onDone() {}, onNewSale() {} } });
      flushEffects(view);
      return view;
    }
  },
  {
    name: "31 Saved as credit, Ama with no phone saved", amount: "25.00",
    async show(env) {
      const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx", env);
      const creditResult = {
        customerId: "c2", customerName: "Ama", phone: "", debtId: "d2",
        amountPesewas: 2500, addedDebtPesewas: 2500, previousDebtPesewas: 0, totalDebtPesewas: 2500,
        initialPaymentPesewas: 0, initialPaymentParts: [], debtAfter: { isInstallmentPlan: false },
        saleTransaction: { createdAt: Date.now() }
      };
      return withLive(() => null, () => ({ type: CreditScreens, props: { route: "CreditSaved", params: { customer: { id: "c2", name: "Ama", phone: "" }, creditResult }, onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }));
    }
  }
];

async function expectReceiptButtons(screen, env) {
  const calls = setNavigator();
  const view = await screen.show(env);
  const copy = findButton(view.tree, "Copy receipt");
  assert.ok(findButton(view.tree, "Send receipt"), `${screen.name}: Send receipt is there`);
  assert.ok(copy, `${screen.name}: Copy receipt is there`);
  await copy.props.onClick();
  const copied = calls.copy.at(-1);
  assert.ok(typeof copied === "string" && copied.includes("GH₵") && copied.includes(screen.amount), `${screen.name}: the copied text keeps ${screen.amount} and GH₵`);
}

// Decided 10 Dec 2026: no app change; VITE_ENABLE_POS_RECEIPTS stays the one switch. On: both buttons
// show; off: neither does (this documents the setting).
for (const screen of OWNER_CASES) {
  test(`${screen.name}, receipts setting on: Send receipt and Copy receipt show, no customer or phone needed`, () => expectReceiptButtons(screen, ON));
  test(`${screen.name}, receipts setting off: Send receipt and Copy receipt are absent`, async () => {
    setNavigator();
    const view = await screen.show({});
    assert.equal(findButton(view.tree, "Send receipt", { substring: true }), null, `${screen.name}: no Send receipt`);
    assert.equal(findButton(view.tree, "Copy receipt", { substring: true }), null, `${screen.name}: no Copy receipt`);
  });
}

for (const screen of SCREENS) {
  test(`${screen.name}: Send receipt and Copy receipt are there, and the text keeps the amount and GH₵`, async () => {
    const calls = setNavigator();
    const view = await screen.show();
    const send = findButton(view.tree, screen.send, { substring: true });
    const copy = findButton(view.tree, "Copy receipt");
    assert.ok(send, `${screen.name}: ${screen.send} is there`);
    assert.ok(copy, `${screen.name}: Copy receipt is there`);
    assert.ok(!copy.props.disabled, `${screen.name}: Copy receipt is enabled`);
    await copy.props.onClick();
    const copied = calls.copy.at(-1);
    assert.equal(typeof copied, "string", `${screen.name}: Copy receipt hands over text`);
    assert.ok(copied.includes("GH₵"), `${screen.name}: the copied text keeps GH₵`);
    assert.ok(copied.includes(screen.amount), `${screen.name}: the copied text keeps the amount ${screen.amount}`);
    assert.match(textOf(view.tree), new RegExp(screen.send), `${screen.name}: the send label is on screen`);
  });
}
