import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordManualDebt, updateCustomerPhone, updateCustomerProfile } from "../src/db/debtLedger.js";
import { INVALID_PHONE_MESSAGE } from "../src/lib/phoneNumber.js";
import { normalizeReceivingNumber } from "../src/pos/momoConfig.js";
import { findButton, flushEffects, loadJsx, render, setLiveQuery } from "./helpers/renderJsx.js";

// D1 6: the places that took the number from the WhatsApp check now take it from phoneNumber.js. Each
// gives the same number for every accepted Ghana format and refuses the same input.
const GOOD = ["0241234567", "024 123 4567", "024-123-4567", "+233241234567", "+233 24 123 4567", "+233-24-123-4567", "233241234567", "233 24 123 4567", "00233241234567", "241234567", "(024) 123 4567", "  0241234567  "];
const BAD = ["12345", "024123456", "02412345678", "0341234567", "+2348031234567", "024123456a", "233+241234567", "(0241234567"];
const EMPTY = ["", "   "];
const NOT_TEXT = [null, undefined, 241234567];
const INTERNATIONAL = "+233241234567";

const ON = { VITE_ENABLE_POS_RECEIPTS: "true" };
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

before(async () => {
  await db.open();
});

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", realNavigator);
  delete globalThis.window;
});

after(async () => {
  db.close();
  await db.delete();
});

// A phone without a share sheet: a number the screen accepts opens that chat, none opens no chat.
function openedLink() {
  const calls = { location: "" };
  Object.defineProperty(globalThis, "navigator", { value: { onLine: true, userAgent: "Mozilla/5.0 (Linux; Android 13; Phone) Mobile" }, configurable: true });
  const win = new EventTarget();
  win.open = () => {};
  win.location = { set href(value) { calls.location = value; } };
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  return calls;
}

async function chatNumbers(show, label) {
  for (const phone of [...GOOD, ...BAD, ...EMPTY, ...NOT_TEXT]) {
    const calls = openedLink();
    const view = await show(phone);
    flushEffects(view);
    await findButton(view.tree, label, { substring: true }).props.onClick();
    assert.match(calls.location, /^whatsapp:\/\/send\?/, String(phone));
    const number = new URL(calls.location).searchParams.get("phone");
    assert.equal(number, GOOD.includes(phone) ? INTERNATIONAL.slice(1) : null, String(phone));
  }
}

test("30 Sale recorded: Send receipt goes to the same number", async () => {
  const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx", ON);
  const transaction = { id: "sale-1", amountPesewas: 500, payment_method: "cash", cashReceivedPesewas: 500, momoReceivedPesewas: 0, createdAt: Date.now(), items_json: "[]" };
  await chatNumbers((phone) => render({ type: SaleRecorded, props: { transaction: { ...transaction, customer_phone: phone }, shopName: "Shop", onDone() {}, onNewSale() {} } }), "Send receipt");
});

test("28 Payment received: Send receipt goes to the same number", async () => {
  const { PaymentReceived } = await loadJsx("src/pos/DebtCollection.jsx", ON);
  setLiveQuery(() => null);
  try {
    await chatNumbers((phone) => render({ type: PaymentReceived, props: { params: {
      collectionId: "col-1", debtId: "d1", customerId: "c1", customerName: "Ama", phone,
      amountPesewas: 1250, remainingPesewas: 875, createdAt: Date.now(), undoExpiresAt: Date.now() - 1000,
      parts: [{ paymentMethod: "cash", amountPesewas: 1250 }], debtAfter: { isInstallmentPlan: false }
    }, onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }), "Send receipt");
  } finally {
    setLiveQuery(null);
  }
});

test("29 Debtor detail: the latest-payment receipt goes to the same number", async () => {
  const { DebtorDetail } = await loadJsx("src/pos/DebtCollection.jsx", ON);
  const debt = { id: "d1", customerId: "c1", customerName: "Ama", amountPesewas: 8000, status: "unpaid", isInstallmentPlan: false, dueDate: "2099-01-01" };
  const payment = { id: "collection-c1", type: "payment", timestamp: Date.now() - 3_600_000, amountPesewas: 3000, collectionParts: [{ method: "Cash", amountPesewas: 3000 }] };
  try {
    await chatNumbers((phone) => {
      const data = { name: "Ama", customerId: "c1", phone, ghanaCardNumber: "", balancePesewas: 8000, debt, unpaidDebts: [debt], unpaidDebtCount: 1, history: [payment] };
      setLiveQuery(([debtId]) => (debtId === "d1" ? data : undefined));
      return render({ type: DebtorDetail, props: { params: { debtId: "d1", customerName: "Ama" }, onBack() {}, onNavigate() {}, onCollect() {}, shopName: "Shop" } });
    }, "Receipt for");
  } finally {
    setLiveQuery(null);
  }
});

test("63 receiving number: the same stored form, and the same refusals", () => {
  for (const phone of GOOD) assert.equal(normalizeReceivingNumber(phone), "0241234567", phone);
  for (const phone of [...BAD, ...EMPTY, ...NOT_TEXT]) assert.equal(normalizeReceivingNumber(phone), null, String(phone));
});

async function newPerson() {
  const { debt, customer } = await recordManualDebt({ name: `Ama ${Math.random()}`, amountPesewas: 1000 });
  return { debt, customerId: customer.id, name: customer.name };
}

const savedPhone = async (customerId) => (await db.customers.get(customerId)).phone;

test("updateCustomerProfile stores the same number, keeps empty as empty, refuses the same", async () => {
  const { customerId, name } = await newPerson();
  for (const phone of GOOD) {
    await updateCustomerProfile({ customerId, name, phone });
    assert.equal(await savedPhone(customerId), INTERNATIONAL, phone);
  }
  for (const phone of BAD) {
    await assert.rejects(updateCustomerProfile({ customerId, name, phone }), { message: INVALID_PHONE_MESSAGE }, phone);
    assert.equal(await savedPhone(customerId), INTERNATIONAL, phone);
  }
  for (const phone of EMPTY) {
    await updateCustomerProfile({ customerId, name, phone });
    assert.equal(await savedPhone(customerId), "", JSON.stringify(phone));
  }
});

test("updateCustomerPhone stores the same number and refuses the same, empty included", async () => {
  const { debt, customerId } = await newPerson();
  for (const phone of GOOD) {
    await updateCustomerPhone({ debt, phone });
    assert.equal(await savedPhone(customerId), INTERNATIONAL, phone);
  }
  for (const phone of [...BAD, ...EMPTY, ...NOT_TEXT]) {
    await assert.rejects(updateCustomerPhone({ debt, phone }), { message: INVALID_PHONE_MESSAGE }, String(phone));
  }
  assert.equal(await savedPhone(customerId), INTERNATIONAL);
});
