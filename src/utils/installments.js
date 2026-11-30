import { PLAN_ERROR, planError } from "../lib/planErrors.js";

export function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const PAYMENT_FREQUENCIES = [
  { value: "weekly", label: "Weekly", daysPerCycle: 7 },
  { value: "bi-weekly", label: "Every 2 weeks", daysPerCycle: 14 },
  { value: "monthly", label: "Monthly", daysPerCycle: 30 }
];

function isPaymentFrequency(value) {
  return PAYMENT_FREQUENCIES.some((frequency) => frequency.value === value);
}

export function getCreditBalanceAfterSale(currentDebtPesewas, saleAmountPesewas) {
  if (!Number.isSafeInteger(currentDebtPesewas) || currentDebtPesewas < 0 ||
    !Number.isSafeInteger(saleAmountPesewas) || saleAmountPesewas <= 0) {
    throw new TypeError("Current debt and sale amounts must be valid whole-pesewa amounts.");
  }
  const balance = currentDebtPesewas + saleAmountPesewas;
  if (!Number.isSafeInteger(balance)) throw new RangeError("The customer's credit balance exceeds the supported amount.");
  return balance;
}

export function getMaximumInstallmentAmountPesewas(currentDebtPesewas, saleAmountPesewas, startToday = false) {
  return getCreditBalanceAfterSale(currentDebtPesewas, saleAmountPesewas);
}

export function assertInstallmentAmountWithinBalance(installmentAmountPesewas, maximumCreditPesewas) {
  if (!Number.isSafeInteger(installmentAmountPesewas) || installmentAmountPesewas <= 0 ||
    !Number.isSafeInteger(maximumCreditPesewas) || maximumCreditPesewas <= 0) {
    throw new TypeError("Installment and credit amounts must be positive whole-pesewa amounts.");
  }
  if (installmentAmountPesewas > maximumCreditPesewas) {
    throw planError(PLAN_ERROR.eachTimeTooHigh, "Installment amount cannot exceed the customer's total credit balance.");
  }
}

export function isValidInstallmentPlanForBalance(plan, balancePesewas) {
  return Boolean(
    plan?.isInstallmentPlan &&
    Number.isSafeInteger(balancePesewas) &&
    balancePesewas > 0 &&
    Number.isSafeInteger(plan.installmentAmount) &&
    plan.installmentAmount > 0 &&
    plan.installmentAmount <= balancePesewas &&
    isPaymentFrequency(plan.frequency) &&
    isValidDateString(plan.nextDueDate)
  );
}

// The calendar day after a YYYY-MM-DD date.
export function dayAfter(dateString) {
  if (!isValidDateString(dateString)) throw new TypeError("A valid date is required.");
  const date = new Date(`${dateString}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function getNextCycleDate(today, frequency) {
  if (!isValidDateString(today) || !isPaymentFrequency(frequency)) {
    throw new TypeError("A valid date and installment frequency are required.");
  }
  return addDueCycles(today, frequency, 1);
}

export function createInstallmentPlan({ amountPesewas, installmentAmountPesewas, frequency, nextDueDate }) {
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas <= 0) {
    throw new TypeError("Debt amount must be a positive integer number of pesewas.");
  }
  if (!Number.isSafeInteger(installmentAmountPesewas) || installmentAmountPesewas <= 0) {
    throw new TypeError("Installment amount must be a positive integer number of pesewas.");
  }
  if (installmentAmountPesewas > amountPesewas) {
    throw planError(PLAN_ERROR.eachTimeTooHigh, "Installment amount cannot exceed the debt amount.");
  }
  if (!isPaymentFrequency(frequency)) {
    throw new TypeError("Installment frequency must be weekly, bi-weekly, or monthly.");
  }
  if (!isValidDateString(nextDueDate)) {
    throw new TypeError("Choose a valid next installment due date.");
  }

  const totalInstallments = Math.ceil(amountPesewas / installmentAmountPesewas);
  return {
    isInstallmentPlan: true,
    installmentAmount: installmentAmountPesewas,
    frequency,
    nextDueDate,
    installmentsRemaining: totalInstallments,
    totalInstallments
  };
}

export function prepareInstallmentPlan({
  amountPesewas,
  installmentAmountPesewas,
  frequency,
  nextDueDate,
  startToday = false,
  initialPaymentLimitPesewas = installmentAmountPesewas
}) {
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas <= 0) {
    throw new TypeError("Debt amount must be a positive integer number of pesewas.");
  }
  if (!isPaymentFrequency(frequency) || !isValidDateString(nextDueDate)) {
    throw new TypeError("A valid installment frequency and due date are required.");
  }
  if (!Number.isSafeInteger(initialPaymentLimitPesewas) || initialPaymentLimitPesewas < 0) {
    throw new TypeError("The initial payment limit must be a non-negative integer number of pesewas.");
  }
  if (!Number.isSafeInteger(installmentAmountPesewas) || installmentAmountPesewas <= 0) {
    throw new TypeError("Installment amount must be a positive integer number of pesewas.");
  }
  if (!startToday) {
    return {
      plan: createInstallmentPlan({ amountPesewas, installmentAmountPesewas, frequency, nextDueDate }),
      initialPaymentPesewas: 0
    };
  }

  const initialPaymentPesewas = Math.min(
    amountPesewas,
    initialPaymentLimitPesewas
  );
  const remainingAmountPesewas = amountPesewas - initialPaymentPesewas;
  if (remainingAmountPesewas === 0) {
    return {
      initialPaymentPesewas,
      plan: {
        isInstallmentPlan: false,
        installmentAmount: initialPaymentPesewas,
        frequency,
        nextDueDate: "",
        installmentsRemaining: 0,
        totalInstallments: 1
      }
    };
  }

  const preparedInstallmentAmountPesewas = Math.min(installmentAmountPesewas, remainingAmountPesewas);
  const installmentsRemaining = Math.ceil(remainingAmountPesewas / preparedInstallmentAmountPesewas);
  return {
    initialPaymentPesewas,
    plan: {
      isInstallmentPlan: true,
      installmentAmount: preparedInstallmentAmountPesewas,
      frequency,
      nextDueDate: addDueCycles(nextDueDate, frequency, 1),
      installmentsRemaining,
      totalInstallments: installmentsRemaining + 1
    }
  };
}

export function addDueCycles(dateString, frequency, cycles) {
  if (!isValidDateString(dateString) || !isPaymentFrequency(frequency)) {
    throw new TypeError("A valid due date and installment frequency are required.");
  }
  if (!Number.isSafeInteger(cycles) || cycles < 0) {
    throw new TypeError("Installment cycles must be a non-negative integer.");
  }

  const date = new Date(`${dateString}T00:00:00.000Z`);
  const { daysPerCycle } = PAYMENT_FREQUENCIES.find((option) => option.value === frequency);
  const dayOffset = cycles * daysPerCycle;
  const updatedTime = date.getTime() + dayOffset * 86_400_000;
  if (!Number.isSafeInteger(dayOffset) || !Number.isFinite(updatedTime) || Math.abs(updatedTime) > 8.64e15) {
    throw new RangeError("The installment date exceeds the supported range.");
  }
  date.setTime(updatedTime);
  const result = date.toISOString().slice(0, 10);
  if (!isValidDateString(result)) throw new RangeError("The installment date exceeds the supported range.");
  return result;
}

// Data model 1H-2: where a plan starts. A plan's terms are installmentAmount, frequency and this start,
// written (as an edit of the debt) when the plan is set or replaced: the first date still due
// (planStartDueDate), money already paid toward that installment (planStartCarryPesewas, the old plan's
// carry plus a payment saved with the plan, as reconcileInstallmentPlanChange works it out) and the point
// in the event order after which payments count (planStartedAt, planStartAfterId: an id made once every
// record of that save is written, so a payment saved with the plan is not counted twice).
export const PLAN_START_FIELDS = Object.freeze(["planStartDueDate", "planStartCarryPesewas", "planStartedAt", "planStartAfterId"]);

// The start of a plan from the plan a writer just worked out (reconcileInstallmentPlanChange): its next
// date and carry become the start. planStartAfterId is made by the caller after the save's last record.
export function planStartFrom(plan, now, afterId) {
  if (!plan?.isInstallmentPlan) return { planStartDueDate: "", planStartCarryPesewas: 0, planStartedAt: now, planStartAfterId: afterId };
  return {
    planStartDueDate: plan.nextDueDate,
    planStartCarryPesewas: plan.installmentPaymentCarryPesewas ?? 0,
    planStartedAt: now,
    planStartAfterId: afterId
  };
}

function isAfterPlanStart(payment, debt) {
  const at = payment.createdAt ?? 0;
  if (at !== debt.planStartedAt) return at > debt.planStartedAt;
  return String(payment.id) > String(debt.planStartAfterId ?? "");
}

function hasPlanStart(debt) {
  return isValidDateString(debt?.planStartDueDate) && Number.isSafeInteger(debt.planStartedAt) &&
    Number.isSafeInteger(debt.planStartCarryPesewas ?? 0);
}

// Delta fix 11: a debt has plan terms when it has an installment amount (installmentAmount > 0); a plan
// set off writes installmentAmount 0. isInstallmentPlan is a cache of isPlanActive (terms and a balance
// above zero), written only by recomputeDebtCache: a plan two phones pay off together ends on both, and
// the undo of the payment that paid it off brings it back.
export function hasPlanTerms(debt) {
  return Number.isSafeInteger(debt?.installmentAmount) && debt.installmentAmount > 0;
}

export function isPlanActive(debt, balancePesewas) {
  return hasPlanTerms(debt) && Number.isSafeInteger(balancePesewas) && balancePesewas > 0;
}

// Data model 1H-2: the plan's progress, worked out from the plan terms and the debt's payment events only,
// so every phone holding the same records gets the same values whatever order they arrived in. Payments
// (rows of the payments table for this debt; not the ones in reversedPaymentIds) after the plan start,
// in createdAt then id order, add to the start carry: each whole installment moves the next due date one
// cycle on; the rest is the carry. A debt with nothing left to pay has no next date and no carry.
// installmentsRemaining and totalInstallments count from money (getPlanProgress: balance and paidPesewas,
// all money paid against the debt), and isInstallmentPlan (isPlanActive). A plan without a start (a record
// from before 1H-2) gets only its counts.
// Pure: the caches recomputeDebtCache writes through writeCache.
export function derivePlanProgress({ debt, balancePesewas, paidPesewas = 0, payments = [], reversedPaymentIds = new Set() }) {
  const installment = debt?.installmentAmount;
  if (!isPlanActive(debt, balancePesewas)) {
    return { isInstallmentPlan: false, installmentsRemaining: 0, totalInstallments: 0, installmentPaymentCarryPesewas: 0, nextDueDate: "" };
  }
  const progress = getPlanProgress({ balancePesewas, installmentAmountPesewas: installment, paidPesewas });
  const counts = { isInstallmentPlan: true, installmentsRemaining: progress.left, totalInstallments: progress.total };
  if (!hasPlanStart(debt) || !isPaymentFrequency(debt.frequency)) return counts;
  const counted = payments
    .filter((payment) => payment.debtId === debt.id && !reversedPaymentIds.has(payment.id) &&
      Number.isSafeInteger(payment.amountPesewas) && payment.amountPesewas > 0 && isAfterPlanStart(payment, debt))
    .sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0) || String(left.id).localeCompare(String(right.id)));
  let paidTowardPlan = debt.planStartCarryPesewas ?? 0;
  for (const payment of counted) {
    paidTowardPlan += payment.amountPesewas;
    if (!Number.isSafeInteger(paidTowardPlan)) throw new RangeError("The installment payment total exceeds the supported amount.");
  }
  return {
    ...counts,
    installmentPaymentCarryPesewas: paidTowardPlan % installment,
    nextDueDate: addDueCycles(debt.planStartDueDate, debt.frequency, Math.floor(paidTowardPlan / installment))
  };
}

export function reconcileInstallmentPayment(debt, paymentPesewas, remainingPesewas) {
  const debtAmountPesewas = debt?.amountPesewas;
  const reconciledBalancePesewas = paymentPesewas + remainingPesewas;
  if (!debt || !Number.isSafeInteger(reconciledBalancePesewas) ||
    !Number.isSafeInteger(paymentPesewas) || paymentPesewas <= 0 ||
    !Number.isSafeInteger(remainingPesewas) || remainingPesewas < 0 ||
    (debtAmountPesewas !== undefined &&
      (!Number.isSafeInteger(debtAmountPesewas) || debtAmountPesewas < 0 ||
        reconciledBalancePesewas !== debtAmountPesewas))) {
    throw new TypeError("Installment reconciliation requires a valid payment and matching debt balance.");
  }
  if (!debt.isInstallmentPlan || remainingPesewas <= 0) {
    return {
      isInstallmentPlan: false,
      installmentsRemaining: 0,
      nextDueDate: "",
      installmentPaymentCarryPesewas: 0
    };
  }

  const installmentAmountPesewas = debt.installmentAmount;
  if (!Number.isSafeInteger(installmentAmountPesewas) || installmentAmountPesewas <= 0) {
    throw new TypeError("This installment plan has an invalid installment amount.");
  }
  if (!isPaymentFrequency(debt.frequency) || !isValidDateString(debt.nextDueDate)) {
    throw new TypeError("This installment plan has invalid schedule details.");
  }
  // Payments left come from the balance (DRIFT-1/2/4), never from the stored counter, so a
  // counter that drifted on an older version cannot block a collection.
  if (!Number.isSafeInteger(reconciledBalancePesewas) || reconciledBalancePesewas <= 0) {
    throw new TypeError("This installment plan has no valid remaining balance.");
  }
  const carryPesewas = debt.installmentPaymentCarryPesewas ?? 0;
  if (!Number.isSafeInteger(carryPesewas) || carryPesewas < 0 || carryPesewas >= installmentAmountPesewas) {
    throw new TypeError("This installment plan has an invalid partial payment balance.");
  }
  const paidTowardInstallmentsPesewas = carryPesewas + paymentPesewas;
  if (!Number.isSafeInteger(paidTowardInstallmentsPesewas)) {
    throw new RangeError("The installment payment total exceeds the supported amount.");
  }

  // The carry and the due date still follow whole installments paid (display and schedule).
  const completedCycles = Math.floor(paidTowardInstallmentsPesewas / installmentAmountPesewas);
  const nextInstallmentsRemaining = Math.ceil(remainingPesewas / installmentAmountPesewas);

  return {
    isInstallmentPlan: nextInstallmentsRemaining > 0,
    installmentsRemaining: nextInstallmentsRemaining,
    nextDueDate: nextInstallmentsRemaining > 0 && completedCycles > 0
      ? addDueCycles(debt.nextDueDate, debt.frequency, completedCycles)
      : debt.nextDueDate,
    installmentPaymentCarryPesewas: nextInstallmentsRemaining > 0
      ? paidTowardInstallmentsPesewas % installmentAmountPesewas
      : 0
  };
}

export function reconcileInstallmentPlanChange(
  debt,
  nextBalancePesewas,
  replacementPlan,
  additionalPaymentPesewas = 0
) {
  if (replacementPlan?.isInstallmentPlan && Number.isSafeInteger(replacementPlan.installmentAmount) &&
    Number.isSafeInteger(nextBalancePesewas) && nextBalancePesewas > 0 &&
    replacementPlan.installmentAmount > nextBalancePesewas) {
    throw planError(PLAN_ERROR.eachTimeTooHigh, "The replacement installment plan is invalid.");
  }
  if (!Number.isSafeInteger(nextBalancePesewas) || nextBalancePesewas <= 0 ||
    !replacementPlan?.isInstallmentPlan ||
    !Number.isSafeInteger(replacementPlan.installmentAmount) ||
    replacementPlan.installmentAmount <= 0 ||
    replacementPlan.installmentAmount > nextBalancePesewas ||
    !isPaymentFrequency(replacementPlan.frequency) ||
    !isValidDateString(replacementPlan.nextDueDate)) {
    throw new TypeError("The replacement installment plan is invalid.");
  }
  if (!Number.isSafeInteger(additionalPaymentPesewas) || additionalPaymentPesewas < 0) {
    throw new TypeError("Additional installment payment must be a non-negative integer.");
  }

  const hasPreviousPlan = Boolean(debt?.isInstallmentPlan);
  const previousBalancePesewas = hasPreviousPlan ? debt.amountPesewas : 0;
  const previousRemaining = hasPreviousPlan
    ? debt.installmentsRemaining ?? Math.ceil(previousBalancePesewas / debt.installmentAmount)
    : 0;
  const previousTotal = hasPreviousPlan ? debt.totalInstallments ?? previousRemaining : 0;
  const previousCarry = hasPreviousPlan ? debt.installmentPaymentCarryPesewas ?? 0 : 0;
  if ((hasPreviousPlan && (
    !Number.isSafeInteger(previousBalancePesewas) || previousBalancePesewas < 0 ||
    !Number.isSafeInteger(previousRemaining) || previousRemaining < 0 ||
    !Number.isSafeInteger(previousTotal) || previousTotal < previousRemaining ||
    !Number.isSafeInteger(previousCarry) || previousCarry < 0 ||
    previousCarry >= debt.installmentAmount
  ))) {
    throw new TypeError("The existing installment plan is invalid.");
  }

  const historicalCompleted = previousTotal - previousRemaining;
  const progressPesewas = previousCarry + additionalPaymentPesewas;
  if (!Number.isSafeInteger(progressPesewas)) {
    throw new RangeError("The installment payment progress exceeds the supported amount.");
  }
  const completedCycles = Math.floor(progressPesewas / replacementPlan.installmentAmount);
  const nextCarry = progressPesewas % replacementPlan.installmentAmount;
  const nextRemaining = Math.ceil(nextBalancePesewas / replacementPlan.installmentAmount);
  // A payment today is already in completedCycles; the replacement plan's total (prepareInstallmentPlan
  // adds 1 for the payment today) would count it a second time.
  const plannedRemaining = additionalPaymentPesewas === 0 &&
    Number.isSafeInteger(replacementPlan.totalInstallments) &&
    replacementPlan.totalInstallments >= nextRemaining
    ? replacementPlan.totalInstallments
    : nextRemaining;
  const nextTotal = historicalCompleted + completedCycles + plannedRemaining;
  if (!Number.isSafeInteger(nextTotal) || nextTotal < nextRemaining) {
    throw new RangeError("The replacement installment schedule exceeds the supported range.");
  }

  return {
    ...replacementPlan,
    installmentsRemaining: nextRemaining,
    totalInstallments: nextTotal,
    // The next payment date chosen on 19 is the date saved (owner rule). It already comes after
    // today's payment, so whole installments paid today (with the old carry) do not move it again.
    nextDueDate: replacementPlan.nextDueDate,
    // Money paid toward the installment due on that date.
    installmentPaymentCarryPesewas: nextCarry
  };
}

export function reconcileInstallmentBalanceCorrection(debt, nextBalancePesewas) {
  if (!debt?.isInstallmentPlan) return {};
  if (!Number.isSafeInteger(nextBalancePesewas) || nextBalancePesewas < 0) {
    throw new TypeError("An installment correction needs a non-negative remaining balance.");
  }
  if (nextBalancePesewas === 0) {
    return {
      isInstallmentPlan: false,
      installmentsRemaining: 0,
      totalInstallments: 0,
      nextDueDate: "",
      installmentPaymentCarryPesewas: 0
    };
  }
  if (!Number.isSafeInteger(debt.installmentAmount) || debt.installmentAmount <= 0 ||
    !isPaymentFrequency(debt.frequency) || !isValidDateString(debt.nextDueDate)) {
    throw new TypeError("This installment plan has an invalid schedule.");
  }

  const carryPesewas = debt.installmentPaymentCarryPesewas ?? 0;
  if (!Number.isSafeInteger(carryPesewas) || carryPesewas < 0 ||
    carryPesewas >= debt.installmentAmount || carryPesewas > nextBalancePesewas) {
    throw new TypeError("This installment plan has an invalid partial payment balance.");
  }

  const previousRemaining = debt.installmentsRemaining ??
    Math.ceil((debt.amountPesewas) / debt.installmentAmount);
  const previousTotal = debt.totalInstallments ?? previousRemaining;
  if (!Number.isSafeInteger(previousRemaining) || previousRemaining <= 0 ||
    !Number.isSafeInteger(previousTotal) || previousTotal < previousRemaining) {
    throw new TypeError("This installment plan has invalid payment counts.");
  }

  const completedInstallments = previousTotal - previousRemaining;
  const nextRemaining = Math.ceil(nextBalancePesewas / debt.installmentAmount);
  const nextTotal = completedInstallments + nextRemaining;
  if (!Number.isSafeInteger(nextTotal) || nextTotal < nextRemaining) {
    throw new RangeError("The installment schedule exceeds the supported range.");
  }

  return {
    isInstallmentPlan: true,
    installmentsRemaining: nextRemaining,
    totalInstallments: nextTotal,
    nextDueDate: debt.nextDueDate,
    installmentPaymentCarryPesewas: carryPesewas
  };
}

// Payments left on a plan: balance ÷ installment amount, rounded up (owner rule, Batch 13).
// The stored installmentsRemaining is only a cache of this value.
export function getInstallmentsLeft(debt) {
  const balance = debt?.amountPesewas;
  if (!debt?.isInstallmentPlan || debt.status === "paid" ||
    !Number.isSafeInteger(balance) || balance <= 0 ||
    !Number.isSafeInteger(debt.installmentAmount) || debt.installmentAmount <= 0) {
    return 0;
  }
  return getPlanProgress({ balancePesewas: balance, installmentAmountPesewas: debt.installmentAmount, paidPesewas: 0 }).left;
}

// Plan card figures for the current period (wiring 29/43/54 "Plan card rows", 21 Nov 2026, and the 53 card):
// paid = money paid toward the installment now due (the stored carry, kept by reconcileInstallmentPayment),
// still needed = the installment minus that, payments left = getInstallmentsLeft (balance ÷ installment,
// rounded up). Money only; never a count of installments paid. null when the debt has no usable plan.
export function getPlanPeriodFigures(debt) {
  const installment = debt?.installmentAmount;
  if (!debt?.isInstallmentPlan || !Number.isSafeInteger(installment) || installment <= 0) return null;
  const carry = debt.installmentPaymentCarryPesewas ?? 0;
  const paidPesewas = Number.isSafeInteger(carry) && carry > 0 ? Math.min(carry, installment) : 0;
  return {
    paidPesewas,
    stillNeededPesewas: installment - paidPesewas,
    paymentsLeft: getInstallmentsLeft(debt)
  };
}

// Plan counts from money only (owner rule, wiring 25, 11 Nov 2026). The stored
// totalInstallments is not read: part payments made counters drift ("Payment 3 of 44").
// left = balance ÷ installment rounded up; paid = money paid ÷ installment rounded down;
// total = paid + left; progress = money paid ÷ (money paid + balance), from 0 to 1.
export function getPlanProgress({ balancePesewas, installmentAmountPesewas, paidPesewas }) {
  const none = { paid: 0, left: 0, total: 0, progress: 0 };
  if (!Number.isSafeInteger(installmentAmountPesewas) || installmentAmountPesewas <= 0) return none;
  const balance = Number.isSafeInteger(balancePesewas) && balancePesewas > 0 ? balancePesewas : 0;
  const paidMoney = Number.isSafeInteger(paidPesewas) && paidPesewas > 0 ? paidPesewas : 0;
  const left = Math.ceil(balance / installmentAmountPesewas);
  const paid = Math.floor(paidMoney / installmentAmountPesewas);
  const owed = paidMoney + balance;
  return { paid, left, total: paid + left, progress: owed > 0 ? paidMoney / owed : 0 };
}

export function isInstallmentDue(debt, today = localDateString()) {
  return debt.isInstallmentPlan &&
    isValidDateString(debt.nextDueDate) &&
    debt.nextDueDate <= today;
}

export function getInstallmentAlertStatus(nextDueDate, frequency, today = localDateString()) {
  if (!isValidDateString(nextDueDate) || !isValidDateString(today)) {
    return { showAlert: false, type: "upcoming", days: 0 };
  }

  const thresholdMap = { weekly: 1, "bi-weekly": 3, monthly: 5 };
  const threshold = thresholdMap[frequency] ?? 1;
  const dueDay = Date.parse(`${nextDueDate}T00:00:00.000Z`);
  const todayDay = Date.parse(`${today}T00:00:00.000Z`);
  const daysUntilDue = Math.round((dueDay - todayDay) / 86_400_000);

  if (daysUntilDue < 0) {
    return { showAlert: true, type: "overdue", days: Math.abs(daysUntilDue) };
  }
  if (daysUntilDue === 0) return { showAlert: true, type: "due_today", days: 0 };
  if (daysUntilDue <= threshold) return { showAlert: true, type: "due_soon", days: daysUntilDue };
  return { showAlert: false, type: "upcoming", days: daysUntilDue };
}
