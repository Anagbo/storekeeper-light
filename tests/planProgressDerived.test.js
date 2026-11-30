import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { recomputeDebtCache, recordManualDebt } from "../src/db/debtLedger.js";
import { createShopDatabase, db } from "../src/db/db.js";
import { createId } from "../src/lib/ids.js";
import { derivePlanProgress } from "../src/utils/installments.js";

// Data model 1H-2: a plan's carry and next due date are worked out from the plan terms and the debt's
// payment events (derivePlanProgress, written by recomputeDebtCache), so two phones that hold the same
// records agree whatever order the records arrived in.

const TABLES = ["debts", "customers", "transactions", "payments"];
const PLAN_FIELDS = ["amountPesewas", "status", "installmentsRemaining", "totalInstallments", "installmentPaymentCarryPesewas", "nextDueDate"];

before(async () => {
  await db.open();
});

beforeEach(async () => {
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
});

after(async () => {
  db.close();
  await db.delete();
});

async function openPlan({ now = 1000 } = {}) {
  const { debt, customer } = await recordManualDebt({
    name: "Esi Owusu",
    amountPesewas: 10000,
    installmentPlan: {
      isInstallmentPlan: true,
      installmentAmount: 2000,
      frequency: "weekly",
      nextDueDate: "2026-12-07",
      installmentsRemaining: 5,
      totalInstallments: 5
    },
    now
  });
  return { debt, customer };
}

// A payment row as another phone saves it (the same shape recordDebtCollection writes).
function paymentFromOtherPhone(debt, amountPesewas, createdAt) {
  return {
    id: createId(),
    shopId: debt.shopId,
    deviceId: "phone-b",
    actorId: "owner",
    v: 1,
    customerId: debt.customerId,
    debtId: debt.id,
    amountPesewas,
    signedAmountPesewas: -amountPesewas,
    paymentMethod: "cash",
    collectionId: createId(),
    collectionType: "debt_collection",
    createdAt,
    updatedAt: createdAt
  };
}

function planFields(debt) {
  return Object.fromEntries(PLAN_FIELDS.map((field) => [field, debt[field]]));
}

test("two payments give the same plan progress on two phones, whatever order they arrive in", async () => {
  const { debt } = await openPlan();
  // Phone A saves 1500 (carry 1500, still due on 07/12); phone B's 1500 arrives later by sync.
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 1500 }], now: 3000 });
  assert.deepEqual(planFields(await db.debts.get(debt.id)), {
    amountPesewas: 8500, status: "unpaid", installmentsRemaining: 5, totalInstallments: 5,
    installmentPaymentCarryPesewas: 1500, nextDueDate: "2026-12-07"
  });
  const fromB = paymentFromOtherPhone(debt, 1500, 2000);
  await db.payments.add(fromB);
  await recomputeDebtCache(debt.customerId);
  const onPhoneA = planFields(await db.debts.get(debt.id));
  // 3000 paid toward 2000 installments: one moves the date a week on, 1000 carries.
  assert.deepEqual(onPhoneA, {
    amountPesewas: 7000, status: "unpaid", installmentsRemaining: 4, totalInstallments: 5,
    installmentPaymentCarryPesewas: 1000, nextDueDate: "2026-12-14"
  });

  // Phone B: the same records, put in the other way round (its own payment first, A's records later).
  const phoneB = createShopDatabase("phone-b", { name: "storekeeper-shop-plan-phone-b" });
  await phoneB.open();
  try {
    for (const name of TABLES) {
      const records = await db.table(name).toArray();
      for (const record of records.reverse()) await phoneB.table(name).put(record);
    }
    await recomputeDebtCache(debt.customerId, phoneB);
    assert.deepEqual(planFields(await phoneB.debts.get(debt.id)), onPhoneA);
  } finally {
    phoneB.close();
    await phoneB.delete();
  }

  // The pure function gives the same result for either order of the payment list.
  const saved = await db.debts.get(debt.id);
  const payments = await db.payments.toArray();
  const forward = derivePlanProgress({ debt: saved, balancePesewas: 7000, paidPesewas: 3000, payments });
  const backward = derivePlanProgress({ debt: saved, balancePesewas: 7000, paidPesewas: 3000, payments: [...payments].reverse() });
  assert.deepEqual(forward, backward);
});

test("a plan with nothing paid is due on its first date with no carry", async () => {
  const { debt } = await openPlan();
  assert.equal(debt.installmentPaymentCarryPesewas, 0);
  assert.equal(debt.nextDueDate, "2026-12-07");
  assert.equal(debt.installmentsRemaining, 5);
  assert.equal(debt.planStartDueDate, "2026-12-07");
  assert.equal(debt.planStartCarryPesewas, 0);
  assert.equal(debt.planStartedAt, 1000);
});

test("undo of a payment puts the carry and the next date back", async () => {
  const { debt } = await openPlan();
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 500 }], now: 2000 });
  const before = planFields(await db.debts.get(debt.id));
  const collection = await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 2500 }], now: 3000 });
  assert.equal(collection.debtAfter.nextDueDate, "2026-12-14");
  assert.equal(collection.debtAfter.installmentPaymentCarryPesewas, 1000);
  await undoDebtCollection({ collectionId: collection.collectionId, now: 4000 });
  assert.deepEqual(planFields(await db.debts.get(debt.id)), before);
  assert.equal(before.installmentPaymentCarryPesewas, 500);
  assert.equal(before.nextDueDate, "2026-12-07");
});

test("a plan edit starts from the carry so far; later payments count toward the new plan", async () => {
  const { debt, customer } = await openPlan();
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 500 }], now: 2000 });
  const edited = await recordManualDebt({
    customerId: customer.id,
    debtId: debt.id,
    name: "Esi Owusu",
    amountPesewas: 1000,
    installmentPlan: {
      isInstallmentPlan: true,
      installmentAmount: 2500,
      frequency: "monthly",
      nextDueDate: "2027-01-04",
      installmentsRemaining: 5,
      totalInstallments: 5
    },
    now: 3000
  });
  assert.equal(edited.debt.planStartCarryPesewas, 500);
  assert.equal(edited.debt.installmentPaymentCarryPesewas, 500);
  assert.equal(edited.debt.nextDueDate, "2027-01-04");
  // A payment saved in the same millisecond as the edit, but after it, still counts (createdAt, then id).
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }], now: 3000 });
  const saved = await db.debts.get(debt.id);
  assert.equal(saved.installmentPaymentCarryPesewas, 0);
  assert.equal(saved.nextDueDate, "2027-02-03");
});

test("an overpayment of the installment moves the date by each whole installment", async () => {
  const { debt } = await openPlan();
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "momo", amountPesewas: 4500 }], now: 2000 });
  const saved = await db.debts.get(debt.id);
  assert.equal(saved.installmentPaymentCarryPesewas, 500);
  assert.equal(saved.nextDueDate, "2026-12-21");
  assert.equal(saved.installmentsRemaining, 3);
});

test("two phones that each collect the whole balance: no next date and no carry", () => {
  const debt = {
    id: "debt-1", isInstallmentPlan: true, installmentAmount: 2000, frequency: "weekly",
    planStartDueDate: "2026-12-07", planStartCarryPesewas: 0, planStartedAt: 1000, planStartAfterId: ""
  };
  const payments = [
    { id: "a", debtId: "debt-1", amountPesewas: 10000, createdAt: 2000 },
    { id: "b", debtId: "debt-1", amountPesewas: 10000, createdAt: 2000 }
  ];
  assert.deepEqual(derivePlanProgress({ debt, balancePesewas: -10000, paidPesewas: 20000, payments }), {
    isInstallmentPlan: false, installmentsRemaining: 0, totalInstallments: 0, installmentPaymentCarryPesewas: 0, nextDueDate: ""
  });
  // A payment that was undone (its id in reversedPaymentIds) does not count.
  assert.deepEqual(
    derivePlanProgress({ debt, balancePesewas: 8000, paidPesewas: 2000, payments: [payments[0], { ...payments[1], amountPesewas: 2000 }], reversedPaymentIds: new Set(["a"]) }),
    { isInstallmentPlan: true, installmentsRemaining: 4, totalInstallments: 5, installmentPaymentCarryPesewas: 0, nextDueDate: "2026-12-14" }
  );
});
