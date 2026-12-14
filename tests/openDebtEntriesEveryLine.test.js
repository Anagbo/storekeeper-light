import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { getCreditReason, getOpenDebtEntryReason } from "../src/lib/creditReason.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// ITEM 28 (step 6 of the ITEM 23 plan, 14 Dec 2026): an open debt entry on 29 and 43 is built from the
// credit events that point to the debt (debtId), each by getCreditReason (every line of a sale, the typed
// reason of a keypad credit), joined in order. An old debt with no linked event keeps its note. Display
// only: amounts and balances are unchanged and nothing is written.

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
});

const DAY = 86_400_000;
const RICE = saleLine({ productId: productIdFor(1), name: "Rice", quantity: 2, unitPricePesewas: 400 }, { saved: true });
const OTHER = saleLine({ productId: null, name: "Other amount", unitPricePesewas: 500 }, { saved: true });

// Two credits on one debt: items plus the Other amount line, then a keypad credit with a reason.
async function twoCredits() {
  const first = await recordCreditSale({ name: "Juju", amountPesewas: 1300, saleItems: [RICE, OTHER], now: Date.now() - 2 * DAY });
  await recordCreditSale({ customerId: first.customerId, name: "Juju", amountPesewas: 700, creditReason: "School fees", now: Date.now() - DAY });
  const debts = (await db.debts.toArray()).filter((debt) => debt.status === "unpaid");
  assert.equal(debts.length, 1, "both credits went on one open debt");
  return debts[0];
}

// The real 29/43 loader: its live query is run against the database, then the screen is drawn with it.
async function openDetail(debtId) {
  const { DebtorDetail } = await loadJsx("src/pos/DebtCollection.jsx");
  const props = { params: { debtId, customerName: "Juju" }, onBack() {}, onNavigate() {}, onCollect() {}, shopName: "My shop" };
  let query;
  setLiveQuery((deps, run) => {
    if (deps?.[0] === debtId && !query) query = run;
    return undefined;
  });
  try {
    render({ type: DebtorDetail, props });
  } finally {
    setLiveQuery(null);
  }
  assert.ok(query, "the 29/43 live query");
  const data = await query();
  setLiveQuery((deps) => (deps?.[0] === debtId ? data : undefined));
  try {
    return { data, view: render({ type: DebtorDetail, props }) };
  } finally {
    setLiveQuery(null);
  }
}

const entryLines = (view) => {
  const list = [...walk(view.tree)].find((node) => node.type === "ul");
  return list ? [...walk(list)].filter((node) => node.type === "li").map((node) => textOf(node)) : [];
};

test("getOpenDebtEntryReason: every linked credit, in order, each with every line; no link keeps the note", () => {
  const debt = { id: "d1", note: "Sale, School fees" };
  const first = { id: "t1", type: "sale", paymentType: "credit", debtId: "d1", createdAt: 1, items_json: JSON.stringify([RICE, OTHER]) };
  const second = { id: "t2", type: "sale", paymentType: "credit", debtId: "d1", createdAt: 2, creditReason: "School fees", items_json: JSON.stringify([{ name: "Sale", quantityMilli: 1000, unit: "piece", total_amount: 700 }]) };
  const elsewhere = { id: "t3", type: "sale", paymentType: "credit", debtId: "d2", createdAt: 3, creditReason: "Gas" };
  const payment = { id: "t4", type: "debt_payment", debtId: "d1", createdAt: 4, note: "Paid" };
  const expected = `${getCreditReason(first)}, School fees`;
  assert.equal(getCreditReason(first), "Rice × 2, Other amount", "every line of the sale, Other amount included");
  assert.equal(getOpenDebtEntryReason(debt, [second, payment, elsewhere, first]), expected, "oldest first; other debts and payments left out");
  assert.equal(getOpenDebtEntryReason(debt, [first, { id: "r1", type: "income_reversal", reversalOfTransactionId: "t2" }, second]), getCreditReason(first), "a reversed credit is not listed");
  assert.equal(getOpenDebtEntryReason({ id: "old", note: "Old fridge, Sale" }, [first, second]), "Old fridge", "an old debt with no linked credit keeps its note");
  assert.equal(getOpenDebtEntryReason({ id: "old", note: "Sale" }, []), "", "No reason written");
  const keypadOnly = { id: "t5", type: "sale", paymentType: "credit", debtId: "d9", createdAt: 1, items_json: JSON.stringify([{ name: "Sale", quantityMilli: 1000, unit: "piece", total_amount: 700 }]) };
  assert.equal(getOpenDebtEntryReason({ id: "d9", note: "Sale" }, [keypadOnly]), "", "a keypad credit with no reason adds nothing");
});

test("29/43: two credits on one debt list every line in order; an old debt keeps its note; amounts unchanged, nothing written", async () => {
  const debt = await twoCredits();
  // An old debt of the same person, saved before credits carried debtId: no linked event.
  await db.debts.add({ id: "old-debt", customerId: debt.customerId, customerName: "Juju", amountPesewas: 900, status: "unpaid", isInstallmentPlan: false, note: "Old fridge, Sale", createdAt: Date.now() - 30 * DAY, updatedAt: Date.now() - 30 * DAY });
  const before = { debts: await db.debts.toArray(), transactions: await db.transactions.toArray() };

  const { data, view } = await openDetail(debt.id);
  assert.equal(data.entryReasons[debt.id], "Rice × 2, Other amount, School fees");
  assert.equal(data.entryReasons["old-debt"], "Old fridge");
  assert.equal(data.balancePesewas, 1300 + 700 + 900, "the balance is unchanged");

  const lines = entryLines(view);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^(?<!GH)₵20\.00Rice × 2, Other amount, School fees · /, "the newer entry, its amount unchanged");
  assert.match(lines[1], /^(?<!GH)₵9\.00Old fridge · /, "the old entry keeps its note");

  assert.deepEqual(await db.debts.toArray(), before.debts, "no debt written");
  assert.deepEqual(await db.transactions.toArray(), before.transactions, "no transaction written");
});
