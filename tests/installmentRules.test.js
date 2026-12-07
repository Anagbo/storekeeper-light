import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { recordDebtCollection } from "../src/db/debts.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { db } from "../src/db/db.js";
import { isInstallmentDue } from "../src/utils/installments.js";

// D1b: the installment rules the deleted reconcileInstallmentPayment tests encoded (removed in
// e7db4b6), checked through the real path: recordManualDebt opens the plan, recordDebtCollection
// saves the payment, and recomputeDebtCache writes the plan fields from derivePlanProgress.
// Same inputs and expected results as the deleted tests.

const TABLES = ["debts", "customers", "transactions", "payments"];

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

async function openPlan({
  name = "Esi Owusu",
  amountPesewas = 10000,
  installmentAmount = 2500,
  frequency = "weekly",
  nextDueDate = "2026-05-01",
  now = 1000
} = {}) {
  const count = Math.ceil(amountPesewas / installmentAmount);
  const { debt } = await recordManualDebt({
    name,
    amountPesewas,
    installmentPlan: {
      isInstallmentPlan: true,
      installmentAmount,
      frequency,
      nextDueDate,
      installmentsRemaining: count,
      totalInstallments: count
    },
    now
  });
  return debt.id;
}

const pay = (debtId, amountPesewas, now) =>
  recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas }], now });

async function planOf(debtId) {
  const debt = await db.debts.get(debtId);
  return {
    isInstallmentPlan: debt.isInstallmentPlan,
    installmentsRemaining: debt.installmentsRemaining,
    nextDueDate: debt.nextDueDate,
    installmentPaymentCarryPesewas: debt.installmentPaymentCarryPesewas
  };
}

test("exact payment advances one installment while underpayment keeps the due date (collection save)", async () => {
  const exact = await openPlan({ name: "Esi Owusu" });
  await pay(exact, 2500, 2000);
  assert.deepEqual(await planOf(exact), {
    isInstallmentPlan: true,
    installmentsRemaining: 3,
    nextDueDate: "2026-05-08",
    installmentPaymentCarryPesewas: 0
  });

  const under = await openPlan({ name: "Kofi Mensah" });
  await pay(under, 2499, 2000);
  assert.deepEqual(await planOf(under), {
    isInstallmentPlan: true,
    installmentsRemaining: 4,
    nextDueDate: "2026-05-01",
    installmentPaymentCarryPesewas: 2499
  });
});

test("a partial payment due today remains due until the full installment is paid (collection save)", async () => {
  const today = "2026-11-04";
  const debtId = await openPlan({ installmentAmount: 2000, nextDueDate: today });
  await pay(debtId, 500, 2000);
  assert.deepEqual(await planOf(debtId), {
    isInstallmentPlan: true,
    installmentsRemaining: 5,
    nextDueDate: "2026-11-04",
    installmentPaymentCarryPesewas: 500
  });
  assert.equal(isInstallmentDue(await db.debts.get(debtId), today), true);

  await pay(debtId, 1500, 3000);
  assert.deepEqual(await planOf(debtId), {
    isInstallmentPlan: true,
    installmentsRemaining: 4,
    nextDueDate: "2026-11-11",
    installmentPaymentCarryPesewas: 0
  });
  assert.equal(isInstallmentDue(await db.debts.get(debtId), today), false);
});

test("late completion advances only the completed cycles, not the elapsed calendar time (collection save)", async () => {
  const debtId = await openPlan({ installmentAmount: 2000, nextDueDate: "2026-11-04" });
  await pay(debtId, 500, Date.parse("2026-11-04T10:00:00Z"));
  // The rest of the installment arrives four weeks after the due date.
  await pay(debtId, 1500, Date.parse("2026-12-02T10:00:00Z"));
  const plan = await planOf(debtId);
  assert.equal(plan.installmentsRemaining, 4);
  assert.equal(plan.nextDueDate, "2026-11-11");
  assert.equal(plan.installmentPaymentCarryPesewas, 0);
});

test("a collection refuses invalid amounts and amounts above the balance, and writes nothing", async () => {
  const debtId = await openPlan();
  const before = await db.debts.get(debtId);
  for (const [amountPesewas, message] of [
    [0, /positive amount/],
    [-1, /positive amount/],
    [1.5, /positive amount/],
    [10001, /debt changed/],
    [Number.MAX_SAFE_INTEGER, /debt changed/]
  ]) {
    await assert.rejects(pay(debtId, amountPesewas, 2000), message, `amount ${amountPesewas}`);
  }
  assert.deepEqual(await db.debts.get(debtId), before);
  assert.equal(await db.payments.count(), 0);
});

// DRIFT fix (Batch 14): a stored counter that disagrees with the balance does not block a
// collection; payments left is written from the balance.
test("a collection ignores a stored counter that disagrees with the balance", async () => {
  for (const installmentsRemaining of [0, 1, 99]) {
    const debtId = await openPlan({ name: `Ama ${installmentsRemaining}` });
    await db.debts.update(debtId, { installmentsRemaining });
    await pay(debtId, 1000, 2000);
    const plan = await planOf(debtId);
    assert.equal(plan.installmentsRemaining, 4, `stored ${installmentsRemaining}`);
    assert.equal(plan.installmentPaymentCarryPesewas, 1000, `stored ${installmentsRemaining}`);
    assert.equal(plan.nextDueDate, "2026-05-01", `stored ${installmentsRemaining}`);
  }
});

test("a collection advances the matching number of bi-weekly and monthly cycles", async () => {
  const biWeekly = await openPlan({ name: "Esi Owusu", frequency: "bi-weekly" });
  await pay(biWeekly, 5000, 2000);
  assert.deepEqual(await planOf(biWeekly), {
    isInstallmentPlan: true,
    installmentsRemaining: 2,
    nextDueDate: "2026-05-29",
    installmentPaymentCarryPesewas: 0
  });

  const monthly = await openPlan({ name: "Kofi Mensah", frequency: "monthly" });
  await pay(monthly, 2500, 2000);
  assert.deepEqual(await planOf(monthly), {
    isInstallmentPlan: true,
    installmentsRemaining: 3,
    nextDueDate: "2026-05-31",
    installmentPaymentCarryPesewas: 0
  });
});
