import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recomputeDebtCache, recordManualDebt } from "../src/db/debtLedger.js";
import { createShopDatabase, db } from "../src/db/db.js";
import { writeCache } from "../src/db/envelope.js";
import { createId } from "../src/lib/ids.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";

// Delta fix 11: isInstallmentPlan is a cache (plan terms and a balance above zero), written only by
// recomputeDebtCache without moving updatedAt, so two phones that together pay a plan off agree.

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

async function openPlan({ now = 1000 } = {}) {
  const { debt } = await recordManualDebt({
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
  return debt;
}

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

async function installmentIssues(database = db) {
  return (await checkLedgerConsistency(database)).issues.filter((issue) => issue.code.startsWith("installment"));
}

test("two phones that each pay part and together clear the plan both end it", async () => {
  const debt = await openPlan();
  const beforeAnyPayment = await db.debts.get(debt.id);
  // Phone A collects 4000: the plan stays.
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 4000 }], now: 3000 });
  assert.equal((await db.debts.get(debt.id)).isInstallmentPlan, true);
  // Phone B collected the other 6000 at the same time; its row arrives by sync.
  const fromB = paymentFromOtherPhone(debt, 6000, 2000);
  await db.payments.add(fromB);
  await recomputeDebtCache(debt.customerId);
  const onA = await db.debts.get(debt.id);
  assert.equal(onA.amountPesewas, 0);
  assert.equal(onA.isInstallmentPlan, false);
  assert.equal(onA.updatedAt, beforeAnyPayment.updatedAt);
  assert.deepEqual(await installmentIssues(), []);

  // Phone B: its debt still says plan (it only saw its own part); A's records arrive later.
  const phoneB = createShopDatabase("phone-b", { name: "storekeeper-shop-plan-flag-phone-b" });
  await phoneB.open();
  try {
    for (const name of TABLES) {
      for (const record of (await db.table(name).toArray()).reverse()) await phoneB.table(name).put(record);
    }
    await phoneB.debts.put(beforeAnyPayment);
    await recomputeDebtCache(debt.customerId, phoneB);
    const onB = await phoneB.debts.get(debt.id);
    assert.equal(onB.isInstallmentPlan, false);
    assert.equal(onB.amountPesewas, 0);
    assert.deepEqual(await installmentIssues(phoneB), []);
  } finally {
    phoneB.close();
    await phoneB.delete();
  }
});

test("the undo of the payment that paid the plan off brings the plan back", async () => {
  const debt = await openPlan();
  await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 500 }], now: 2000 });
  const before = await db.debts.get(debt.id);
  const collection = await recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 9500 }], now: 3000 });
  assert.equal((await db.debts.get(debt.id)).isInstallmentPlan, false);
  await undoDebtCollection({ collectionId: collection.collectionId, now: 4000 });
  const after = await db.debts.get(debt.id);
  assert.equal(after.isInstallmentPlan, true);
  assert.equal(after.nextDueDate, before.nextDueDate);
  assert.equal(after.installmentPaymentCarryPesewas, 500);
  assert.equal(after.updatedAt, before.updatedAt);
  assert.deepEqual(await installmentIssues(), []);
});

test("a correction to zero ends the plan through the recompute; the plan terms stay", async () => {
  const debt = await openPlan();
  const saved = await db.debts.get(debt.id);
  await correctDebtBalance({ debtId: debt.id, expectedUpdatedAt: saved.updatedAt, newBalancePesewas: 0, reasonCode: "wrong_amount", now: 2000 });
  const corrected = await db.debts.get(debt.id);
  assert.equal(corrected.status, "paid");
  assert.equal(corrected.isInstallmentPlan, false);
  assert.equal(corrected.installmentAmount, 2000);
  assert.equal(corrected.nextDueDate, "");
  assert.deepEqual(await installmentIssues(), []);
});

test("a plan edit sets the flag through the recompute, and a hand-set flag is a consistency issue", async () => {
  const { debt } = await recordManualDebt({ name: "Kofi Mensah", amountPesewas: 6000, dueDate: "2026-12-20", now: 1000 });
  assert.equal(debt.isInstallmentPlan, false);
  const edited = await recordManualDebt({
    customerId: debt.customerId,
    name: "Kofi Mensah",
    debtId: debt.id,
    amountPesewas: 2000,
    installmentPlan: {
      isInstallmentPlan: true,
      installmentAmount: 2000,
      frequency: "weekly",
      nextDueDate: "2026-12-07",
      installmentsRemaining: 4,
      totalInstallments: 4
    },
    now: 2000
  });
  assert.equal(edited.debt.isInstallmentPlan, true);
  assert.equal((await db.debts.get(debt.id)).isInstallmentPlan, true);
  assert.deepEqual(await installmentIssues(), []);

  // A flag written by hand that disagrees with the terms and balance is reported, and the recompute
  // puts it right without moving updatedAt.
  const savedBefore = await db.debts.get(debt.id);
  await writeCache(db.debts, debt.id, { isInstallmentPlan: false });
  assert.deepEqual((await installmentIssues()).map((issue) => issue.code).includes("installment_flag_mismatch"), true);
  await recomputeDebtCache(debt.customerId);
  const fixed = await db.debts.get(debt.id);
  assert.equal(fixed.isInstallmentPlan, true);
  assert.equal(fixed.updatedAt, savedBefore.updatedAt);
});
