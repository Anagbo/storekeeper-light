import { db } from "./db.js";
import { addEvent, addThing, updateThing, writeCache } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { upsertCustomer } from "./customers.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { runIdempotentSave } from "./saveAttempts.js";
import { createId } from "../lib/ids.js";
import { debtPersonName } from "../lib/debtName.js";
import { PLAN_ERROR, planError } from "../lib/planErrors.js";
import { isValidGhanaCardNumber, normalizeGhanaCardNumber } from "../lib/ghanaCardNumber.js";
import { currentShopCountry } from "./shopState.js";
import { normalizeWhatsAppPhone } from "../utils/whatsapp.js";
import { INVALID_PHONE_MESSAGE, isValidPhone } from "../lib/phoneNumber.js";
import { needsSignature, signatureThresholdOf } from "../config/features.js";
import { getShopRecord } from "./shops.js";
import { getMomoConfirmedPesewas, getMomoDetails, getMomoVerification, MOMO_VERIFICATION } from "../pos/momoMapping.js";
import {
  derivePlanProgress,
  isValidDateString,
  getPlanProgress,
  isValidInstallmentPlanForBalance,
  localDateString,
  planStartFrom,
  reconcileInstallmentBalanceCorrection,
  reconcileInstallmentPlanChange
} from "../utils/installments.js";
import { deriveBalances } from "../utils/derivedBalances.js";
import { PAID_WHEN_ADDED } from "../utils/financials.js";

function normalizeInitialPaymentParts(parts, totalPesewas, defaultMethod) {
  const paymentParts = parts ?? (totalPesewas > 0
    ? [{ paymentMethod: defaultMethod, amountPesewas: totalPesewas }]
    : []);
  if (!Array.isArray(paymentParts)) {
    throw new TypeError("Initial payment parts must be a list.");
  }
  const amounts = { cash: 0, momo: 0 };
  for (const part of paymentParts) {
    if (!["cash", "momo"].includes(part?.paymentMethod) ||
      !Number.isSafeInteger(part.amountPesewas) ||
      part.amountPesewas <= 0) {
      throw new TypeError("Each initial payment part needs a valid method and positive amount.");
    }
    amounts[part.paymentMethod] += part.amountPesewas;
    if (!Number.isSafeInteger(amounts[part.paymentMethod])) {
      throw new RangeError("The initial payment exceeds the supported amount.");
    }
  }
  const normalizedTotalPesewas = amounts.cash + amounts.momo;
  if (!Number.isSafeInteger(normalizedTotalPesewas) || normalizedTotalPesewas !== totalPesewas) {
    throw planError(PLAN_ERROR.paymentPartsMismatch, "Initial payment parts must add up to the initial payment amount.");
  }
  return ["cash", "momo"]
    .filter((method) => amounts[method] > 0)
    .map((paymentMethod) => ({ paymentMethod, amountPesewas: amounts[paymentMethod] }));
}

export const DEBT_ADJUSTMENT_REASON_CODES = [
  "wrong_amount",
  "customer_dispute",
  "returned_goods",
  "debt_forgiven",
  "other"
];

function getDebtBalance(debt) {
  return debt?.amountPesewas;
}

// The fields of a debt that are caches (target-data-model.md section 5): written only by
// recomputeDebtCache, through writeCache. A writer never puts them in an edit of the debt.
// Data model 1H-2: the plan's carry and next due date are caches too (derivePlanProgress), and so is
// isInstallmentPlan (delta fix 11: plan terms and a balance above zero, isPlanActive).
export const DEBT_CACHE_FIELDS = Object.freeze([
  "amountPesewas", "status", "isInstallmentPlan", "installmentsRemaining", "totalInstallments",
  "installmentPaymentCarryPesewas", "nextDueDate"
]);

export function withoutDebtCacheFields(changes) {
  const copy = { ...changes };
  for (const field of DEBT_CACHE_FIELDS) delete copy[field];
  return copy;
}

// The one rule (data model 1D): sums the person's records that carry signedAmountPesewas and writes,
// only through writeCache, customers.totalDebtPesewas and each of their debts' balance
// (amountPesewas, the one balance field since 1H-1), status (paid at zero) and plan progress (installmentsRemaining = balance ÷ installment
// rounded up; totalInstallments = getPlanProgress paid + left, owner rule 11 Nov 2026), the plan's carry
// and next due date (derivePlanProgress, 1H-2), and isInstallmentPlan (true while the debt has plan terms
// and a balance above zero, delta fix 11). Every write that changes what a person owes or a plan
// ends with this call, and so do restore and the undo of a payment. Not derived: the plan terms and the
// due date (the agreement); a paid debt keeps its due date (readers ignore it once paid).
// Returns the person and their debts as saved.
export async function recomputeDebtCache(customerId, database = db) {
  const customer = await findCustomer({ customerId }, database);
  if (!customer) throw new Error("The customer could not be found.");
  const [debts, transactions, payments] = await Promise.all([
    database.debts.where("customerId").equals(customer.id).toArray(),
    database.transactions.where("customerId").equals(customer.id).toArray(),
    database.payments.where("customerId").equals(customer.id).toArray()
  ]);
  const derived = deriveBalances({ transactions, payments });
  // A payment row undone by an income_reversal (reversalOf is the payment's id) no longer counts.
  const reversedPaymentIds = new Set(transactions
    .filter((record) => record.type === "income_reversal" && record.reversalOf)
    .map((record) => record.reversalOf));
  const savedDebts = [];
  for (const debt of debts) {
    const balancePesewas = derived.byDebt.get(debt.id) ?? 0;
    if (balancePesewas < 0) throw new RangeError(`Debt ${debt.id} would be paid more than it owes.`);
    const changes = {
      amountPesewas: balancePesewas,
      status: balancePesewas > 0 ? "unpaid" : "paid",
      // Plan counts, carry and next due date (derivePlanProgress): the same on every phone.
      ...derivePlanProgress({
        debt,
        balancePesewas,
        paidPesewas: derived.paidByDebt.get(debt.id) ?? 0,
        payments,
        reversedPaymentIds
      })
    };
    const changed = Object.fromEntries(Object.entries(changes).filter(([field, value]) => debt[field] !== value));
    // cache: worked out from the events, so updatedAt stays.
    if (Object.keys(changed).length) await writeCache(database.debts, debt.id, changed);
    savedDebts.push({ ...debt, ...changes });
  }
  const totalDebtPesewas = derived.totalPesewas;
  if (totalDebtPesewas < 0) throw new RangeError("The customer would be paid more than they owe.");
  if (customer.totalDebtPesewas !== totalDebtPesewas) {
    await writeCache(database.customers, customer.id, { totalDebtPesewas });
  }
  return { customer: { ...customer, totalDebtPesewas }, debts: savedDebts };
}

// A debt's derived balance, from the person's events (the same sum recomputeDebtCache writes).
async function getDerivedDebtBalance(debt, database = db) {
  const [transactions, payments] = await Promise.all([
    database.transactions.where("customerId").equals(debt.customerId).toArray(),
    database.payments.where("customerId").equals(debt.customerId).toArray()
  ]);
  return deriveBalances({ transactions, payments }).byDebt.get(debt.id) ?? 0;
}

function assertPesewasAmount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer number of pesewas.`);
  }
}

function assertCorrectionReason(reasonCode, reasonNote) {
  if (!DEBT_ADJUSTMENT_REASON_CODES.includes(reasonCode)) {
    throw new TypeError("Choose a valid reason for the debt correction.");
  }
  if (reasonCode === "other" && !reasonNote?.trim()) {
    throw new TypeError("Add a note when the correction reason is Other.");
  }
}

// Data model 1C: a person is found by id only, never by name (two people may share one).
async function findCustomer({ customerId }, database = db) {
  if (!customerId) return null;
  return (await database.customers.get(customerId)) ?? null;
}

// The person a write is about: the saved person with this id, or, with no id, a new person (the
// app has already asked about a same-name or same-phone match, rules_global.duplicate_person).
export async function resolveCustomer({
  customerId,
  name = "",
  phone = "",
  ghanaCardNumber = "",
  now = Date.now()
}, database = db) {
  if (customerId) {
    const existingCustomer = await findCustomer({ customerId }, database);
    if (!existingCustomer) throw new Error("The customer could not be found.");
    return existingCustomer;
  }
  const cleanName = name.trim();
  if (!cleanName) throw new TypeError("A customer name is required.");
  return upsertCustomer({
    name: cleanName,
    phone,
    ghanaCardNumber,
    now
  }, database);
}

function assertManualDebtPlan(plan, balancePesewas) {
  if (plan === null || plan === undefined) return;
  if (!isValidInstallmentPlanForBalance(plan, balancePesewas)) {
    const eachTimeTooHigh = plan.isInstallmentPlan && Number.isSafeInteger(plan.installmentAmount) &&
      plan.installmentAmount > balancePesewas;
    throw eachTimeTooHigh
      ? planError(PLAN_ERROR.eachTimeTooHigh, "The manual debt installment plan is invalid.")
      : new TypeError("The manual debt installment plan is invalid.");
  }
}

export async function recordManualDebt({
  customerId,
  name,
  phone = "",
  ghanaCardNumber = "",
  debtId,
  amountPesewas,
  initialPaymentPesewas = 0,
  initialPaymentParts = null,
  paymentMethod = "cash",
  note = "",
  dueDate = "",
  installmentPlan = null,
  takenOn = "",
  attemptId,
  now = Date.now()
}) {
  assertCan("add_manual_debt");
  const cleanName = name.trim();
  const cleanNote = note.trim();
  // Taken on (53): the day the debt was taken, today or earlier. The record times stay
  // the time it was entered; history orders the debt by this date.
  if (takenOn && (!isValidDateString(takenOn) || takenOn > localDateString(new Date(now)))) {
    throw new TypeError("Taken on must be today or an earlier date.");
  }
  const cleanGhanaCardNumber = normalizeGhanaCardNumber(ghanaCardNumber);
  if (!cleanName) throw new TypeError("A customer name is required.");
  assertPesewasAmount(amountPesewas, "The manual debt amount");
  if (amountPesewas <= 0) throw new TypeError("The manual debt amount must be greater than zero.");
  if (!Number.isSafeInteger(initialPaymentPesewas) || initialPaymentPesewas < 0) {
    throw new TypeError("Initial payment must be a non-negative whole-pesewa amount.");
  }
  // The payment today may be more than the amount added: 19's "Maximum today" is the whole balance
  // (older debt + amount added). The limit is checked below, once the older balance is known.
  if (!["cash", "momo"].includes(paymentMethod)) {
    throw new TypeError("Choose cash or MoMo for the initial payment.");
  }
  if (!isValidGhanaCardNumber(cleanGhanaCardNumber)) {
    throw new TypeError("Enter a valid Ghana Card number.");
  }
  if (dueDate && !isValidDateString(dueDate)) throw new TypeError("Choose a valid debt due date.");

  const normalizedPaymentParts = normalizeInitialPaymentParts(
    initialPaymentParts,
    initialPaymentPesewas,
    paymentMethod
  );
  // Read from the raw parts: normalizing keeps only method and amount (F1, Batch 4b).
  const momoVerification = getMomoVerification(
    initialPaymentParts ?? [{ paymentMethod, amountPesewas: initialPaymentPesewas }]
  ) || MOMO_VERIFICATION.merchantConfirmed;
  // What 62 confirmed for the MoMo part (refuses a part saved for more than that).
  const momoConfirmedPesewas = getMomoConfirmedPesewas(
    initialPaymentParts ?? [{ paymentMethod, amountPesewas: initialPaymentPesewas }]
  );

  // D11: the same attemptId with the same details returns the first save, never a second one.
  const attemptContent = {
    momoConfirmedPesewas, customerId, name: cleanName, phone, ghanaCardNumber: cleanGhanaCardNumber, debtId, amountPesewas, initialPaymentPesewas,
    initialPaymentParts: normalizedPaymentParts, paymentMethod, note: cleanNote, dueDate, installmentPlan, takenOn
  };
  return runIdempotentSave({ db, tables: [db.debts, db.customers, db.transactions, db.payments, db.shop], attemptId, content: attemptContent, now }, async () => {
    // The shop's signature threshold now (1H-2: a shop setting), read inside the save so the save
    // starts at once (an await before it let a later save run first); this credit event keeps the
    // answer in its own signatureRequired.
    const signatureThreshold = signatureThresholdOf(await getShopRecord(db));
    const customer = await resolveCustomer({
      customerId,
      name: cleanName,
      phone,
      ghanaCardNumber: cleanGhanaCardNumber,
      now
    });
    const matchingDebts = (await db.debts.where("customerId").equals(customer.id).toArray())
      .filter((debt) => debt.status === "unpaid");
    const existingDebt = debtId
      ? matchingDebts.find((debt) => debt.id === debtId)
      : matchingDebts[0];
    if (debtId && !existingDebt) throw planError(PLAN_ERROR.debtChanged, "The selected unpaid debt could not be found.");

    const previousBalancePesewas = existingDebt ? getDebtBalance(existingDebt) : 0;
    assertPesewasAmount(previousBalancePesewas, "The current debt balance");
    // The customer's other open entries (older data can have more than one). A payment larger than
    // the amount added pays the entry added to first, then the others, oldest first (as recordCreditSale does).
    const otherDebts = matchingDebts
      .filter((candidate) => candidate !== existingDebt)
      .sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0));
    const otherBalances = otherDebts.map((candidate) => getDebtBalance(candidate));
    otherBalances.forEach((balance) => assertPesewasAmount(balance, "The current debt balance"));
    const owedBeforePesewas = previousBalancePesewas + otherBalances.reduce((sum, balance) => sum + balance, 0);
    if (!Number.isSafeInteger(owedBeforePesewas + amountPesewas)) {
      throw new RangeError("The combined debt exceeds the supported amount.");
    }
    if (initialPaymentPesewas > owedBeforePesewas + amountPesewas) {
      throw planError(PLAN_ERROR.paymentTooHigh, "Initial payment cannot exceed the customer's total debt after this addition.", { maximumPesewas: owedBeforePesewas + amountPesewas });
    }
    // The part of the payment that pays the amount added is recorded as before; the rest pays
    // older debt and is recorded as a real debt collection.
    const addedPaymentPesewas = Math.min(initialPaymentPesewas, amountPesewas);
    let extraLeftPesewas = initialPaymentPesewas - addedPaymentPesewas;
    const extraToTargetPesewas = Math.min(extraLeftPesewas, previousBalancePesewas);
    extraLeftPesewas -= extraToTargetPesewas;
    const extraToOthers = [];
    otherDebts.forEach((candidate, index) => {
      const paidPesewas = Math.min(extraLeftPesewas, otherBalances[index]);
      if (paidPesewas > 0) extraToOthers.push({ debt: candidate, balancePesewas: otherBalances[index], paidPesewas });
      extraLeftPesewas -= paidPesewas;
    });
    const netAddedDebtPesewas = amountPesewas - addedPaymentPesewas - extraToTargetPesewas;
    const newBalancePesewas = previousBalancePesewas + netAddedDebtPesewas;
    if (!Number.isSafeInteger(newBalancePesewas)) {
      throw new RangeError("The combined debt exceeds the supported amount.");
    }
    // A settled debt carries no plan: 19 sends a "no plan" object when everything is paid today.
    const appliedPlan = newBalancePesewas === 0 && installmentPlan && !installmentPlan.isInstallmentPlan
      ? null
      : installmentPlan;
    assertManualDebtPlan(appliedPlan, newBalancePesewas);
    // Progress toward the new plan: the part of today's payment that lands on this debt (the amount
    // added and its older balance; the ledger counts both as paid against it). The date chosen on 19
    // is saved as is (reconcileInstallmentPlanChange), so the payment today does not move it.
    const planProgressPesewas = addedPaymentPesewas + extraToTargetPesewas;

    const debt = existingDebt
      ? {
          ...existingDebt,
          // No name copy written (the name is the person's); an older debt keeps the copy it has.
          customerId: customer.id,
          phone: phone.trim() || existingDebt.phone || customer.phone || "",
          customer_phone: phone.trim() || existingDebt.customer_phone || customer.phone || "",
          ghanaCardNumber: cleanGhanaCardNumber || existingDebt.ghanaCardNumber || customer.ghanaCardNumber || "",
          // A debt with no plan before gets the same reconcile (no earlier plan, so no earlier carry).
          ...(appliedPlan
            ? reconcileInstallmentPlanChange(existingDebt, newBalancePesewas, appliedPlan, planProgressPesewas)
            : existingDebt.isInstallmentPlan
              ? reconcileInstallmentBalanceCorrection(existingDebt, newBalancePesewas)
              : {}),
          ...(!appliedPlan && !existingDebt.isInstallmentPlan && dueDate ? { dueDate } : {}),
          note: cleanNote || existingDebt.note || "",
          signatureRequired: existingDebt.signatureRequired === true || needsSignature(amountPesewas, signatureThreshold),
          updatedAt: now
        }
      : {
          id: createId(),
          // The name is the person's (customerId -> customers); the debt keeps no copy of it.
          customerId: customer.id,
          phone: phone.trim() || customer.phone || "",
          customer_phone: phone.trim() || customer.phone || "",
          ghanaCardNumber: cleanGhanaCardNumber || customer.ghanaCardNumber || "",
          // A new plan starts fresh: only the payment today counts, carried modulo the installment
          // (owner rule, 11 Nov 2026), the same reconcile as a debt with no plan before.
          ...(appliedPlan?.isInstallmentPlan
            ? reconcileInstallmentPlanChange({ isInstallmentPlan: false }, newBalancePesewas, appliedPlan, planProgressPesewas)
            : appliedPlan ?? {
              isInstallmentPlan: false,
              installmentAmount: 0,
              frequency: "",
              nextDueDate: "",
              installmentsRemaining: 0,
              totalInstallments: 0,
              installmentPaymentCarryPesewas: 0
            }),
          dueDate: appliedPlan ? "" : dueDate,
          // Caches: recomputeDebtCache works them out from the events below.
          amountPesewas: 0,
          note: cleanNote,
          signatureRequired: needsSignature(amountPesewas, signatureThreshold),
          ...(takenOn && { takenOn }),
          status: "unpaid",
          createdAt: now,
          updatedAt: now
        };

    // Split each method's payment into the part that pays the amount added and the rest (older debt).
    let addedLeftPesewas = addedPaymentPesewas;
    const addedParts = [];
    const extraParts = [];
    for (const part of normalizedPaymentParts) {
      const toAdded = Math.min(part.amountPesewas, addedLeftPesewas);
      addedLeftPesewas -= toAdded;
      if (toAdded > 0) addedParts.push({ paymentMethod: part.paymentMethod, amountPesewas: toAdded });
      if (part.amountPesewas - toAdded > 0) extraParts.push({ paymentMethod: part.paymentMethod, amountPesewas: part.amountPesewas - toAdded });
    }
    const addedMomoPesewas = addedParts.filter((part) => part.paymentMethod === "momo").reduce((sum, part) => sum + part.amountPesewas, 0);

    const initialIncomeTransactionId = addedPaymentPesewas > 0 ? createId() : null;
    if (initialIncomeTransactionId) {
      for (const method of ["cash", "momo"]) {
        const methodParts = addedParts.filter((part) => part.paymentMethod === method);
        const methodTotal = methodParts.reduce((sum, part) => sum + part.amountPesewas, 0);
        if (methodTotal === 0) continue;
        const incomeTxId = methodParts.length === 1 && addedParts.length === 1
          ? initialIncomeTransactionId
          : createId();
        await addEvent(db.transactions, {
          id: incomeTxId,
          ...(customer?.id && { customerId: customer.id }),
          debtId: debt.id,
          type: "income",
          // money_rules: the part paid at the time is Money in, not Paid back (financials.js reads this kind).
          paymentKind: PAID_WHEN_ADDED,
          amountPesewas: methodTotal,
          total_amount: methodTotal,
          payment_method: method,
          ...(method === "momo" && getMomoDetails(momoVerification, momoConfirmedPesewas)),
          customer_name: customer.name,
          customer_phone: phone.trim() || customer.phone || "",
          items_json: "[]",
          note: `Debt payment from ${customer.name}`,
          createdAt: now,
          updatedAt: now
        });
        for (const part of methodParts) {
          await addEvent(db.payments, {
            id: createId(),
            ...(customer?.id && { customerId: customer.id }),
            debtId: debt.id,
            amountPesewas: part.amountPesewas,
            signedAmountPesewas: -part.amountPesewas,
            paymentMethod: method,
            ...(method === "momo" && getMomoDetails(momoVerification)),
            customer_name: customer.name,
            createdAt: now,
            updatedAt: now,
            transactionId: incomeTxId
          });
        }
      }
    }

    // The rest of the payment pays older debt: a real debt collection, as recordCreditSale writes it
    // (income transaction and payment row with a collectionId; counted as a debt payment in Money in).
    if (extraParts.length > 0) {
      const extraTargets = [
        ...(extraToTargetPesewas > 0 ? [{ debtId: debt.id, paidPesewas: extraToTargetPesewas }] : []),
        ...extraToOthers.map((other) => ({ debtId: other.debt.id, paidPesewas: other.paidPesewas }))
      ];
      const remainingExtraParts = extraParts.map((part) => ({ ...part }));
      const extraAllocations = [];
      for (const target of extraTargets) {
        let targetLeft = target.paidPesewas;
        for (const part of remainingExtraParts) {
          if (targetLeft === 0) break;
          const allocated = Math.min(part.amountPesewas, targetLeft);
          if (allocated === 0) continue;
          part.amountPesewas -= allocated;
          targetLeft -= allocated;
          extraAllocations.push({ debtId: target.debtId, paymentMethod: part.paymentMethod, amountPesewas: allocated });
        }
      }
      const extraCollectionId = createId();
      for (const method of ["cash", "momo"]) {
        const methodAllocations = extraAllocations.filter((allocation) => allocation.paymentMethod === method);
        const methodTotal = methodAllocations.reduce((sum, allocation) => sum + allocation.amountPesewas, 0);
        if (methodTotal === 0) continue;
        const extraTxId = createId();
        await addEvent(db.transactions, {
          id: extraTxId,
          ...(customer?.id && { customerId: customer.id }),
          debtId: methodAllocations[0].debtId,
          collectionId: extraCollectionId,
          collectionType: "debt_collection",
          type: "income",
          amountPesewas: methodTotal,
          total_amount: methodTotal,
          payment_method: method,
          // The confirmed amount is on the record that holds the MoMo money for the amount added, otherwise here.
          ...(method === "momo" && getMomoDetails(momoVerification, addedMomoPesewas > 0 ? undefined : momoConfirmedPesewas)),
          customer_name: customer.name,
          customer_phone: phone.trim() || customer.phone || "",
          items_json: "[]",
          note: `Debt payment from ${customer.name}`,
          createdAt: now,
          updatedAt: now
        });
        for (const allocation of methodAllocations) {
          await addEvent(db.payments, {
            id: createId(),
            ...(customer?.id && { customerId: customer.id }),
            debtId: allocation.debtId,
            amountPesewas: allocation.amountPesewas,
            signedAmountPesewas: -allocation.amountPesewas,
            paymentMethod: method,
            ...(method === "momo" && getMomoDetails(momoVerification)),
            customer_name: customer.name,
            collectionId: extraCollectionId,
            collectionType: "debt_collection",
            createdAt: now,
            updatedAt: now,
            transactionId: extraTxId
          });
        }
      }
    }
    // The customer's other open entries that the extra payment reached only receive a payment: their
    // balance, status and plan progress (a plan paid off ends) are recomputeDebtCache's.

    const event = {
      id: createId(),
      type: "manual_debt",
      debtId: debt.id,
      customerId: customer.id,
      amountPesewas: 0,
      total_amount: 0,
      creditExtendedPesewas: amountPesewas,
      // Data model 1D: Add to debt increases what the person owes by the amount added.
      signedAmountPesewas: amountPesewas,
      // The threshold as it is now, for this credit event only (rules_global.customer_proof.threshold_scope).
      signatureRequired: needsSignature(amountPesewas, signatureThreshold),
      previousBalancePesewas,
      newBalancePesewas,
      note: cleanNote,
      ...(takenOn && { takenOn }),
      itemDescription: "",
      customer_name: customer.name,
      createdAt: now,
      updatedAt: now,
      payment_method: null,
      items_json: "[]"
    };

    // A plan set here starts after every payment row of this save (planStartFrom, data model 1H-2).
    if (appliedPlan?.isInstallmentPlan) Object.assign(debt, planStartFrom(debt, now, createId()));
    // The debt is a thing: stamped when made, its updatedAt moved by this real edit (Add to debt).
    if (existingDebt) {
      const { id: _id, ...debtChanges } = withoutDebtCacheFields(debt);
      await updateThing(db.debts, debt.id, debtChanges);
    } else await addThing(db.debts, debt);
    await addEvent(db.transactions, event);
    const recomputed = await recomputeDebtCache(customer.id);
    return {
      debt: recomputed.debts.find((item) => item.id === debt.id),
      customer: recomputed.customer,
      event,
      initialPaymentPesewas,
      initialPaymentParts: normalizedPaymentParts
    };
  });
}

export async function updateCustomerProfile({
  customerId,
  name,
  phone,
  ghanaCardNumber,
  expectedUpdatedAt,
  now = Date.now()
}) {
  const cleanName = name.trim();
  const cleanPhone = phone === undefined ? undefined : phone.trim();
  const cleanGhanaCardNumber = ghanaCardNumber === undefined
    ? undefined
    : normalizeGhanaCardNumber(ghanaCardNumber);

  if (!cleanName) throw new TypeError("A customer name is required.");
  if (cleanPhone !== undefined && !isValidPhone(cleanPhone)) {
    throw new TypeError(INVALID_PHONE_MESSAGE);
  }
  if (cleanGhanaCardNumber !== undefined && !isValidGhanaCardNumber(cleanGhanaCardNumber)) {
    throw new TypeError("Enter a valid Ghana Card number.");
  }
  const normalizedPhone = cleanPhone === undefined
    ? undefined
    : normalizeWhatsAppPhone(cleanPhone, currentShopCountry()) || "";

  if (!customerId) throw new TypeError("A customer is required to update a profile.");
  return runTransactionWithTimeout(db, [db.customers, db.debts], async () => {
    const customer = await resolveCustomer({ customerId, now });
    if (expectedUpdatedAt !== undefined && customer.updatedAt !== expectedUpdatedAt) {
      throw new Error("The customer changed before the profile could be updated.");
    }

    const customerUpdates = {
      name: cleanName,
      nameLower: cleanName.toLowerCase(),
      ...(cleanPhone !== undefined && { phone: normalizedPhone }),
      ...(cleanGhanaCardNumber !== undefined && { ghanaCardNumber: cleanGhanaCardNumber }),
      updatedAt: now
    };
    await updateThing(db.customers, customer.id, customerUpdates);

    // A debt keeps no name copy (every screen reads the person's name by customerId), so a name edit
    // rewrites no debt. The person's open debts still follow a new phone or Ghana Card number. Events
    // already saved (sales, payments, corrections, reminders) keep the name they were saved with.
    if (cleanPhone !== undefined || cleanGhanaCardNumber !== undefined) {
      const matchingDebts = (await db.debts.where("customerId").equals(customer.id).toArray())
        .filter((debt) => debt.status === "unpaid");
      await Promise.all(matchingDebts.map((debt) => updateThing(db.debts, debt.id, {
        ...(cleanPhone !== undefined && { phone: normalizedPhone, customer_phone: normalizedPhone }),
        ...(cleanGhanaCardNumber !== undefined && { ghanaCardNumber: cleanGhanaCardNumber }),
        updatedAt: now
      })));
    }

    return { ...customer, ...customerUpdates };
  });
}

export async function correctDebtBalance({
  debtId,
  expectedUpdatedAt,
  newBalancePesewas,
  reasonCode,
  reasonNote = "",
  actorId,
  now = Date.now()
}) {
  assertCan("correct_debts");
  assertPesewasAmount(newBalancePesewas, "The corrected balance");
  assertCorrectionReason(reasonCode, reasonNote);
  if (!Number.isFinite(expectedUpdatedAt)) {
    throw new TypeError("A debt version is required to correct the balance.");
  }

  return runTransactionWithTimeout(db, [db.debts, db.customers, db.transactions, db.payments], async () => {
    const debt = await db.debts.get(debtId);
    const previousBalancePesewas = getDebtBalance(debt);
    if (!debt || debt.status !== "unpaid" || !Number.isSafeInteger(previousBalancePesewas)) {
      throw new Error("Only a valid unpaid debt can be corrected.");
    }
    if (debt.updatedAt !== expectedUpdatedAt) {
      throw new Error("The debt changed before the balance could be corrected.");
    }
    if (newBalancePesewas === previousBalancePesewas) {
      throw new TypeError("The corrected balance must be different from the current balance.");
    }
    if (newBalancePesewas > previousBalancePesewas) {
      throw new TypeError("A correction cannot increase the balance. Use Add to debt instead.");
    }

    if (!debt.customerId) throw new Error("The debt has no customer.");
    const customer = await resolveCustomer({ customerId: debt.customerId, now });
    // The person's current name (an older debt's copy only when the person has none).
    const customerName = debtPersonName(debt, customer);
    // Data model 1D: the correction is a delta from the balance the events give; the cache must agree.
    const [personTransactions, personPayments] = await Promise.all([
      db.transactions.where("customerId").equals(customer.id).toArray(),
      db.payments.where("customerId").equals(customer.id).toArray()
    ]);
    const derived = deriveBalances({ transactions: personTransactions, payments: personPayments });
    if ((derived.byDebt.get(debtId) ?? 0) !== previousBalancePesewas) {
      throw new Error("The debt events do not reconcile with the corrected balance.");
    }
    const deltaPesewas = newBalancePesewas - previousBalancePesewas;
    const installmentUpdates = reconcileInstallmentBalanceCorrection(debt, newBalancePesewas);
    if (installmentUpdates.isInstallmentPlan) {
      // A correction adds no payment, so the money paid stays (the same rule as recomputeDebtCache).
      installmentUpdates.totalInstallments = getPlanProgress({
        balancePesewas: newBalancePesewas,
        installmentAmountPesewas: debt.installmentAmount,
        paidPesewas: derived.paidByDebt.get(debtId) ?? 0
      }).total;
    }
    // What the debt looks like after the correction (the snapshot on the event). The balance, status
    // and counts in it are what recomputeDebtCache will write; the edit itself never writes them.
    const debtUpdates = {
      customerId: customer.id,
      amountPesewas: newBalancePesewas,
      // A correction to zero settles the debt exactly like a full payment (14 Nov 2026), so every
      // view agrees. Like a payment (1H-2) it keeps the agreed due date; a paid debt is due on no date.
      ...(newBalancePesewas === 0 ? { status: "paid" } : {}),
      ...installmentUpdates,
      updatedAt: now
    };
    const debtBefore = {
      amountPesewas: previousBalancePesewas,
      status: debt.status,
      dueDate: debt.dueDate ?? "",
      isInstallmentPlan: debt.isInstallmentPlan ?? false,
      installmentAmount: debt.installmentAmount ?? 0,
      frequency: debt.frequency ?? "",
      nextDueDate: debt.nextDueDate ?? "",
      installmentsRemaining: debt.installmentsRemaining ?? 0,
      totalInstallments: debt.totalInstallments ?? 0,
      installmentPaymentCarryPesewas: debt.installmentPaymentCarryPesewas ?? 0
    };
    const debtAfter = { ...debtBefore, ...debtUpdates };
    const adjustment = {
      id: createId(),
      type: "debt_adjustment",
      debtId,
      customerId: customer.id,
      previousBalancePesewas,
      newBalancePesewas,
      deltaPesewas,
      // Data model 1D: a correction is a delta record, plus the balance it meant to set.
      signedAmountPesewas: deltaPesewas,
      intendedBalancePesewas: newBalancePesewas,
      reasonCode,
      reasonNote: reasonNote.trim(),
      // Without a given actor the envelope stamp supplies the local owner (meta.localOwnerActorId).
      ...(typeof actorId === "string" && actorId.trim() && { actorId: actorId.trim() }),
      debtBefore,
      debtAfter,
      customer_name: customerName,
      customer_phone: debt.phone ?? debt.customer_phone ?? customer.phone ?? "",
      amountPesewas: 0,
      total_amount: 0,
      payment_method: null,
      items_json: "[]",
      createdAt: now,
      updatedAt: now
    };

    await addEvent(db.transactions, adjustment);
    // A correction is an edit by the owner: updatedAt moves.
    await updateThing(db.debts, debtId, withoutDebtCacheFields(debtUpdates));
    const recomputed = await recomputeDebtCache(customer.id);

    return {
      debt: recomputed.debts.find((item) => item.id === debtId),
      customer: recomputed.customer,
      adjustment
    };
  });
}

// Temporary compatibility wrappers for the legacy UI until its editor is
// migrated to correctDebtBalance and updateCustomerProfile.
export async function updateCustomerPhone({
  debt,
  phone,
  updateAllMatching = false,
  now = Date.now()
}) {
  const normalizedPhone = normalizeWhatsAppPhone(phone, currentShopCountry());
  if (!normalizedPhone) throw new TypeError(INVALID_PHONE_MESSAGE);
  // One transaction from the person's read to the write (updateCustomerProfile joins it), so a rename
  // saved meanwhile is never written back with the name read before it.
  return runTransactionWithTimeout(db, [db.customers, db.debts], async () => {
    if (updateAllMatching) {
      if (!debt.customerId) throw new Error("The debt has no customer.");
      const customer = await resolveCustomer({ customerId: debt.customerId, now });
      await updateCustomerProfile({
        customerId: customer.id,
        name: customer.name,
        phone: normalizedPhone,
        now
      });
      return db.debts.where("customerId").equals(customer.id).toArray();
    }
    // The person's current name (a debt keeps no copy; an older debt's copy only when the person has none).
    const person = debt.customerId ? await db.customers.get(debt.customerId) : null;
    const updated = await updateCustomerProfile({
      customerId: debt.customerId,
      name: debtPersonName(debt, person),
      phone: normalizedPhone,
      now
    });
    return db.debts.where("customerId").equals(updated.id).toArray();
  });
}
