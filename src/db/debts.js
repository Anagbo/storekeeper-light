import { db } from "./db.js";
import { addEvent, addThing, updateThing } from "./envelope.js";
import { takeInvoiceNo, takeReceiptNo } from "./receiptNumber.js";
import { assertCan } from "./ownerOnly.js";
import { upsertCustomer } from "./customers.js";
import { recomputeDebtCache, withoutDebtCacheFields } from "./debtCache.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { runIdempotentSave } from "./saveAttempts.js";
import { withCostAtSale } from "./products.js";
import { withStockAtSale, writeStockAfterSale } from "./onHand.js";
import { createId } from "../lib/ids.js";
import { PLAN_ERROR, planError } from "../lib/planErrors.js";
import { isValidGhanaCardNumber } from "../lib/ghanaCardNumber.js";
import { formatGhs, SHARED_MONEY } from "../lib/money.js";
import { needsSignature, signatureThresholdOf } from "../config/features.js";
import { getShopRecord } from "./shops.js";
import { normalizeSaleItems, totalSaleItemsPesewas, withPriceLevel } from "../lib/saleItems.js";
import { QUANTITY_SCALE, isQuantityMilli } from "../lib/quantity.js";
import { DEFAULT_UNIT, normalizeUnit } from "../lib/units.js";
import { cleanCreditReason as cleanCreditReasonText } from "../lib/creditReason.js";
import { getMomoConfirmedPesewas, getMomoDetails, getMomoVerification, MOMO_VERIFICATION } from "../pos/momoMapping.js";
import {
  assertInstallmentAmountWithinBalance,
  getCreditBalanceAfterSale,
  isValidDateString,
  PAYMENT_FREQUENCIES,
  planStartFrom,
  reconcileInstallmentPlanChange
} from "../utils/installments.js";

export const COLLECTION_UNDO_WINDOW_MS = 10_000;

const DEBT_STATE_FIELDS = [
  "amountPesewas",
  "status",
  "dueDate",
  "isInstallmentPlan",
  "installmentAmount",
  "frequency",
  "nextDueDate",
  "installmentsRemaining",
  "totalInstallments",
  "installmentPaymentCarryPesewas"
];

function getDebtState(debt) {
  return Object.fromEntries(DEBT_STATE_FIELDS.map((field) => [field, debt[field]]));
}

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

// The person a saved debt belongs to. Every debt carries customerId; a debt without one, or whose
// person is not saved, is an error (never a lookup by name).
async function getDebtCustomer(debt) {
  if (!debt?.customerId) throw new Error("The debt has no customer.");
  const customer = await db.customers.get(debt.customerId);
  if (!customer) throw new Error("The customer could not be found.");
  return customer;
}

// A person's open debts, by id only (data model 1C: never by name), oldest id first.
async function getUnpaidCustomerDebts(customerId) {
  if (!customerId) return [];
  return (await db.debts.where("customerId").equals(customerId).toArray())
    .filter((debt) => debt.status === "unpaid");
}

async function getUnpaidCustomerBalance(customerId) {
  const debts = await getUnpaidCustomerDebts(customerId);
  return debts.reduce((total, debt) => {
    const amount = debt.amountPesewas;
    if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(total + amount)) {
      throw new RangeError("The customer's current debt has an invalid or unsupported amount.");
    }
    return total + amount;
  }, 0);
}

// The person's caches worked out again from their events (recomputeDebtCache); returns the person.
export async function refreshCustomerDebtBalance(customer) {
  if (!customer?.id) return customer;
  return (await recomputeDebtCache(customer.id, db)).customer;
}

function isSameDebtState(left, right) {
  return DEBT_STATE_FIELDS.every((field) => left[field] === right[field]);
}

export function normalizeCollectionParts(parts) {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new TypeError("Add at least one payment part.");
  }
  let totalPesewas = 0;
  const normalizedParts = parts.map((part) => {
    if (!["cash", "momo"].includes(part?.paymentMethod) ||
      !Number.isSafeInteger(part.amountPesewas) ||
      part.amountPesewas <= 0) {
      throw new TypeError("Each collection part needs a valid payment method and positive amount.");
    }
    totalPesewas += part.amountPesewas;
    if (!Number.isSafeInteger(totalPesewas)) {
      throw new RangeError("The collection total exceeds the supported amount.");
    }
    return { paymentMethod: part.paymentMethod, amountPesewas: part.amountPesewas };
  });
  return { normalizedParts, totalPesewas };
}

// The agreement side of a credit sale: the open debt the credit goes on (its note, plan and due date),
// or a new one. It writes no balance: the sale event recordCreditSale writes next carries the amount,
// and recomputeDebtCache works the balance out from it. The debt it returns carries the balance this
// credit will give (amountPesewas), for the sale's own arithmetic.
async function addDebtToCustomer({
  name,
  phone = "",
  ghanaCardNumber = "",
  customerId,
  amountPesewas,
  note = "",
  installmentPlan = null,
  dueDate = "",
  transactionId,
  signatureRequired = false,
  now = Date.now()
}) {
  const customerName = name.trim();
  const cleanGhanaCardNumber = ghanaCardNumber.trim().toUpperCase();
  if (!customerName) throw new TypeError("A customer name is required to record debt.");
  if (!customerId) throw new TypeError("A debt needs a customerId.");
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas < 0) {
    throw new TypeError("Debt amount must be a non-negative integer number of pesewas.");
  }

  const existingDebts = await getUnpaidCustomerDebts(customerId);

  const existingDebt = existingDebts[0];
  if (existingDebt) {
    const existingAmount = existingDebt.amountPesewas ?? 0;
    if (!Number.isSafeInteger(existingAmount) || existingAmount < 0) {
      throw new RangeError("The customer's current debt has an invalid amount.");
    }
    const combinedAmount = existingAmount + amountPesewas;
    if (!Number.isSafeInteger(combinedAmount)) {
      throw new RangeError("The combined customer debt exceeds the supported amount.");
    }
    if (installmentPlan?.installmentAmount > 0) {
      if (!Number.isSafeInteger(installmentPlan.installmentAmount) ||
        !PAYMENT_FREQUENCIES.some(({ value }) => value === installmentPlan.frequency) ||
        installmentPlan.installmentAmount > combinedAmount ||
        (installmentPlan.nextDueDate && !isValidDateString(installmentPlan.nextDueDate))) {
        throw new TypeError("The installment plan does not fit the remaining customer debt.");
      }
    }

    const combinedNote = [
      existingDebt.note?.trim(),
      amountPesewas > 0 ? note.trim() : ""
    ].filter(Boolean).join(", ");
    let updatedInstallmentData = {};
    if (installmentPlan?.installmentAmount > 0 && installmentPlan.frequency) {
      const installmentsRemaining = Math.ceil(combinedAmount / installmentPlan.installmentAmount);
      const existingRemaining = existingDebt.installmentsRemaining ??
        (existingDebt.installmentAmount > 0 ? Math.ceil(existingAmount / existingDebt.installmentAmount) : 0);
      const paidInstallments = Math.max(
        0,
        (existingDebt.totalInstallments ?? existingRemaining) - existingRemaining
      );
      updatedInstallmentData = {
        isInstallmentPlan: combinedAmount > 0,
        installmentAmount: installmentPlan.installmentAmount,
        frequency: installmentPlan.frequency,
        installmentPaymentCarryPesewas: 0,
        nextDueDate: combinedAmount > 0
          ? installmentPlan.nextDueDate || existingDebt.nextDueDate || ""
          : "",
        installmentsRemaining: combinedAmount > 0 ? installmentsRemaining : 0,
        totalInstallments: combinedAmount > 0 ? installmentsRemaining + paidInstallments : paidInstallments
      };
    } else if (existingDebt.isInstallmentPlan && existingDebt.installmentAmount > 0) {
      const previousRemaining = existingDebt.installmentsRemaining ?? Math.ceil(existingAmount / existingDebt.installmentAmount);
      const nextRemaining = Math.ceil(combinedAmount / existingDebt.installmentAmount);
      updatedInstallmentData = {
        installmentsRemaining: nextRemaining,
        totalInstallments: (existingDebt.totalInstallments ?? previousRemaining) + nextRemaining - previousRemaining
      };
    }
    // No name copy on the debt (the name is the person's, by customerId); an older debt keeps its own.
    const updatedDebt = withoutDebtCacheFields({
      customerId,
      phone: phone.trim() || existingDebt.phone || existingDebt.customer_phone || "",
      customer_phone: phone.trim() || existingDebt.customer_phone || existingDebt.phone || "",
      ghanaCardNumber: cleanGhanaCardNumber || existingDebt.ghanaCardNumber || "",
      ...(!existingDebt.isInstallmentPlan && !installmentPlan && dueDate ? { dueDate } : {}),
      ...updatedInstallmentData,
      note: combinedNote,
      // Decided when each credit is saved (rules_global.customer_proof.threshold_scope); never undone.
      signatureRequired: existingDebt.signatureRequired === true || signatureRequired,
      updatedAt: now
    });
    // A credit added to an open debt edits it (note, plan): updatedAt moves.
    await updateThing(db.debts, existingDebt.id, updatedDebt);
    return { ...existingDebt, ...updatedDebt, amountPesewas: combinedAmount, isAddon: true };
  }

  if (amountPesewas === 0) return null;
  if (installmentPlan?.isInstallmentPlan &&
    (!Number.isSafeInteger(installmentPlan.installmentAmount) ||
      installmentPlan.installmentAmount <= 0 ||
      installmentPlan.installmentAmount > amountPesewas ||
      !PAYMENT_FREQUENCIES.some(({ value }) => value === installmentPlan.frequency) ||
      !isValidDateString(installmentPlan.nextDueDate))) {
    throw new TypeError("The installment plan does not fit the remaining customer debt.");
  }

  const newDebt = {
    id: createId(),
    ...(transactionId && { transactionId }),
    // The name is the person's (customerId -> customers); the debt keeps no copy of it.
    customerId,
    phone: phone.trim(),
    customer_phone: phone.trim(),
    ghanaCardNumber: cleanGhanaCardNumber,
    ...(installmentPlan ?? {
      isInstallmentPlan: false,
      installmentAmount: 0,
      frequency: "",
      nextDueDate: "",
      installmentsRemaining: 0,
      totalInstallments: 0,
      installmentPaymentCarryPesewas: 0
    }),
    dueDate: installmentPlan ? "" : dueDate,
    // Caches: recomputeDebtCache works them out from the sale event.
    amountPesewas: 0,
    note: note.trim(),
    signatureRequired,
    status: "unpaid",
    createdAt: now,
    updatedAt: now
  };
  // The debt is a thing: stamped with the envelope when made.
  await addThing(db.debts, newDebt);
  return { ...newDebt, amountPesewas, isAddon: false };
}

// customerId: the person picked on 17 or "Use this person" on 34. Without one, the sale is for a new
// person (34 Next or "Save as a new person"), even when someone with the same name exists.
export async function recordCreditSale({
  amountPesewas,
  customerId,
  name,
  phone = "",
  ghanaCardNumber = "",
  dueDate = "",
  installmentPlan = null,
  initialPaymentPesewas = 0,
  initialPaymentParts = null,
  paymentMethod = "cash",
  note = "Sale",
  itemDescription = note,
  quantityMilli = QUANTITY_SCALE,
  unit = DEFAULT_UNIT,
  transactionNote = "",
  saleItems = [],
  creditReason = "",
  priceLevelId,
  customerPriceLevelId,
  customerAllowedPriceLevelIds,
  attemptId,
  now = Date.now()
}) {
  assertCan("sell");
  const cleanName = name.trim();
  const cleanPhone = phone.trim();
  const cleanNote = note.trim() || "Sale";
  const cleanItemDescription = itemDescription.trim() || cleanNote;
  // rules_global.credit_reason: the reason typed on 18 is saved in its own field; the transaction note
  // reads "{reason} · {Name}" and the debt note is the reason. items_json and itemDescription stay.
  const cleanCreditReason = cleanCreditReasonText(creditReason);
  const cleanTransactionNote = transactionNote.trim() || `${cleanCreditReason || cleanNote} · ${cleanName}`;
  const cleanGhanaCardNumber = ghanaCardNumber.trim().toUpperCase();
  const cleanSaleItems = withPriceLevel(normalizeSaleItems(saleItems), priceLevelId);
  if (!cleanName) throw new TypeError("A customer name is required to record a credit sale.");
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas <= 0) {
    throw new TypeError("Sale amount must be a positive integer number of pesewas.");
  }
  if (cleanSaleItems.length && totalSaleItemsPesewas(cleanSaleItems) !== amountPesewas) {
    throw new TypeError("Item totals must match the sale amount.");
  }
  // Data model 1E: the sale's own quantity has the sale line's shape (quantityMilli and a unit).
  if (!isQuantityMilli(quantityMilli)) {
    throw new TypeError("Sale quantity must be greater than zero.");
  }
  const cleanUnit = normalizeUnit(unit);
  if (!Number.isSafeInteger(initialPaymentPesewas) || initialPaymentPesewas < 0) {
    throw new TypeError("Initial payment must be a non-negative whole-pesewa amount.");
  }
  if (installmentPlan?.isInstallmentPlan && (
    !Number.isSafeInteger(installmentPlan.installmentAmount) ||
    installmentPlan.installmentAmount <= 0 ||
    !PAYMENT_FREQUENCIES.some(({ value }) => value === installmentPlan.frequency) ||
    !isValidDateString(installmentPlan.nextDueDate) ||
    !Number.isSafeInteger(installmentPlan.installmentsRemaining) ||
    installmentPlan.installmentsRemaining <= 0
  )) {
    throw new TypeError("The installment plan has invalid schedule details.");
  }
  if (!["cash", "momo"].includes(paymentMethod)) {
    throw new TypeError("Choose cash or MoMo for the initial payment.");
  }
  if (!isValidGhanaCardNumber(cleanGhanaCardNumber)) {
    throw new TypeError("Enter a valid Ghana Card number.");
  }
  if (dueDate && !isValidDateString(dueDate)) {
    throw new TypeError("Choose a valid credit due date.");
  }
  const transactionId = createId();
  // Stored on every record that holds MoMo money from this sale (F1).
  const momoVerification = getMomoVerification(
    initialPaymentParts ?? [{ paymentMethod, amountPesewas: initialPaymentPesewas }]
  ) || MOMO_VERIFICATION.merchantConfirmed;
  // What 62 confirmed for the MoMo part (refuses a part saved for more than that).
  const momoConfirmedPesewas = getMomoConfirmedPesewas(
    initialPaymentParts ?? [{ paymentMethod, amountPesewas: initialPaymentPesewas }]
  );

  // D11: the same attemptId with the same details returns the first save, never a second one.
  const attemptContent = {
    amountPesewas, customerId: customerId ?? "", name: cleanName, phone: cleanPhone, ghanaCardNumber: cleanGhanaCardNumber, dueDate, installmentPlan,
    initialPaymentPesewas, initialPaymentParts, paymentMethod, note: cleanNote, itemDescription: cleanItemDescription,
    quantityMilli, unit: cleanUnit, transactionNote: cleanTransactionNote, saleItems: cleanSaleItems, creditReason: cleanCreditReason,
    ...(priceLevelId && { priceLevelId }),
    ...(customerPriceLevelId && { customerPriceLevelId }),
    ...(customerAllowedPriceLevelIds && { customerAllowedPriceLevelIds })
  };
  return runIdempotentSave({ db, tables: [db.debts, db.customers, db.transactions, db.payments, db.products, db.stockEvents, db.shop, db.meta], attemptId, content: attemptContent, now }, async () => {
    // The shop's signature threshold now (1H-2: a shop setting), read inside the save so the save
    // starts at once (an await before it let a later save run first); this credit event keeps the
    // answer in its own signatureRequired.
    const signatureThreshold = signatureThresholdOf(await getShopRecord(db));
    // The person first (the transaction rolls a new person back if a check below fails).
    const customer = await upsertCustomer({
      customerId,
      name: cleanName,
      phone: cleanPhone,
      ghanaCardNumber: cleanGhanaCardNumber,
      priceLevelId: customerPriceLevelId,
      allowedPriceLevelIds: customerAllowedPriceLevelIds,
      now
    });
    const previousDebtPesewas = await getUnpaidCustomerBalance(customer.id);
    const existingDebtBeforeSale = (await getUnpaidCustomerDebts(customer.id))[0] ?? null;
    const maximumCreditPesewas = getCreditBalanceAfterSale(previousDebtPesewas, amountPesewas);
    if (initialPaymentPesewas > maximumCreditPesewas) {
      throw planError(PLAN_ERROR.paymentTooHigh, "Initial payment cannot exceed the customer's total credit balance.", { maximumPesewas: maximumCreditPesewas });
    }
    const normalizedPaymentParts = normalizeInitialPaymentParts(
      initialPaymentParts,
      initialPaymentPesewas,
      paymentMethod
    );
    const remainingCreditPesewas = maximumCreditPesewas - initialPaymentPesewas;
    if (installmentPlan && !installmentPlan.isInstallmentPlan && remainingCreditPesewas > 0) {
      throw new TypeError("An installment sale needs a valid installment plan.");
    }
    if (installmentPlan?.isInstallmentPlan) {
      if (!Number.isSafeInteger(installmentPlan.installmentAmount) ||
        installmentPlan.installmentAmount <= 0 ||
        !PAYMENT_FREQUENCIES.some(({ value }) => value === installmentPlan.frequency) ||
        !isValidDateString(installmentPlan.nextDueDate) ||
        !Number.isSafeInteger(installmentPlan.installmentsRemaining) ||
        installmentPlan.installmentsRemaining <= 0) {
        throw new TypeError("The installment plan has invalid schedule details.");
      }
      assertInstallmentAmountWithinBalance(installmentPlan.installmentAmount, remainingCreditPesewas);
      if (installmentPlan.installmentsRemaining !== Math.ceil(
        remainingCreditPesewas / installmentPlan.installmentAmount
      )) {
        throw planError(PLAN_ERROR.debtChanged, "The installment schedule does not match the remaining credit balance.");
      }
    }
    const debtResult = await addDebtToCustomer({
      name: customer.name,
      phone: cleanPhone,
      ghanaCardNumber: cleanGhanaCardNumber,
      customerId: customer.id,
      amountPesewas,
      note: cleanCreditReason || cleanNote,
      dueDate,
      transactionId,
      signatureRequired: needsSignature(amountPesewas - Math.min(initialPaymentPesewas, amountPesewas), signatureThreshold),
      now
    });
    const salePaymentPesewas = Math.min(initialPaymentPesewas, amountPesewas);
    let remainingPaymentPesewas = initialPaymentPesewas;
    let remainingSalePaymentPesewas = salePaymentPesewas;
    const remainingPaymentParts = normalizedPaymentParts.map((part) => ({ ...part }));
    const salePaymentByMethod = { cash: 0, momo: 0 };
    const excessPaymentParts = [];
    let paymentAppliedToExistingDebtPesewas = 0;
    const unpaidDebts = await getUnpaidCustomerDebts(customer.id);
    let planStart = null;
    unpaidDebts.sort((left, right) =>
      Number(right.id === debtResult.id) - Number(left.id === debtResult.id) ||
      (left.createdAt ?? 0) - (right.createdAt ?? 0)
    );
    for (const debt of unpaidDebts) {
      // The sale's own debt owes this credit too (its event is written below).
      const currentAmount = (debt.amountPesewas) + (debt.id === debtResult.id ? amountPesewas : 0);
      if (!Number.isSafeInteger(currentAmount) || currentAmount < 0) {
        throw new RangeError("The customer's current debt has an invalid amount.");
      }
      const paidPesewas = Math.min(currentAmount, remainingPaymentPesewas);
      const remainingAmountPesewas = currentAmount - paidPesewas;
      let paymentToAllocatePesewas = paidPesewas;
      const saleAllocations = [];
      for (const part of remainingPaymentParts) {
        if (paymentToAllocatePesewas === 0) break;
        const allocatedPesewas = Math.min(part.amountPesewas, paymentToAllocatePesewas);
        const salePartPesewas = Math.min(allocatedPesewas, remainingSalePaymentPesewas);
        const excessPartPesewas = allocatedPesewas - salePartPesewas;
        part.amountPesewas -= allocatedPesewas;
        paymentToAllocatePesewas -= allocatedPesewas;
        remainingPaymentPesewas -= allocatedPesewas;
        remainingSalePaymentPesewas -= salePartPesewas;
        salePaymentByMethod[part.paymentMethod] += salePartPesewas;
        if (salePartPesewas > 0) {
          saleAllocations.push({ paymentMethod: part.paymentMethod, amountPesewas: salePartPesewas });
        }
        if (excessPartPesewas > 0) {
          if (debt.id === debtResult.id) {
            paymentAppliedToExistingDebtPesewas += excessPartPesewas;
          }
          excessPaymentParts.push({
            debtId: debt.id,
            paymentMethod: part.paymentMethod,
            amountPesewas: excessPartPesewas
          });
        }
      }

      if (paidPesewas === 0 && !(debt.id === debtResult.id && installmentPlan)) continue;

      let installmentUpdates = {};
      if (debt.id === debtResult.id && installmentPlan) {
        if (installmentPlan.isInstallmentPlan && remainingCreditPesewas > 0) {
          installmentUpdates = reconcileInstallmentPlanChange(
            existingDebtBeforeSale ?? { isInstallmentPlan: false },
            remainingAmountPesewas,
            installmentPlan,
            paymentAppliedToExistingDebtPesewas
          );
          // Written once every record of this sale is saved (planStartFrom, data model 1H-2).
          planStart = { debtId: debt.id, plan: installmentUpdates };
        } else {
          // No plan on this sale's debt: the plan terms go (isInstallmentPlan follows, delta fix 11).
          installmentUpdates = { installmentAmount: 0, frequency: "" };
        }
      }
      // The balance, status, plan flag, counts, carry and next date are recomputeDebtCache's (derived
      // from the payment rows below; a plan this payment pays off ends there); only the plan terms are
      // written here.
      const paidUpdates = {
        ...withoutDebtCacheFields(installmentUpdates)
      };
      // The sale's own debt is edited by this sale (its plan can change): updatedAt moves. Another
      // open entry only receives a payment: nothing to edit.
      if (debt.id === debtResult.id) await updateThing(db.debts, debt.id, { ...paidUpdates, updatedAt: now });

      for (const part of saleAllocations) {
        await addEvent(db.payments, {
          id: createId(),
          ...(customer?.id && { customerId: customer.id }),
          debtId: debt.id,
          amountPesewas: part.amountPesewas,
          paymentMethod: part.paymentMethod,
          ...(part.paymentMethod === "momo" && getMomoDetails(momoVerification)),
          customer_name: customer.name,
          createdAt: now,
          updatedAt: now,
          transactionId
        });
      }
    }
    if (remainingPaymentPesewas > 0 || remainingSalePaymentPesewas > 0) {
      throw planError(PLAN_ERROR.debtChanged, "The customer's debt changed before the installment payment could be recorded.");
    }

    const excessPaymentCollectionId = excessPaymentParts.length > 0 ? createId() : "";
    for (const method of ["cash", "momo"]) {
      const methodParts = excessPaymentParts.filter((part) => part.paymentMethod === method);
      const methodTotalPesewas = methodParts.reduce((sum, part) => sum + part.amountPesewas, 0);
      if (methodTotalPesewas === 0) continue;
      const excessPaymentTransactionId = createId();
      const firstDebt = unpaidDebts.find((debt) => debt.id === methodParts[0].debtId);
      await addEvent(db.transactions, {
        id: excessPaymentTransactionId,
        ...(customer?.id && { customerId: customer.id }),
        ...(firstDebt?.id && { debtId: firstDebt.id }),
        collectionId: excessPaymentCollectionId,
        collectionType: "debt_collection",
        type: "income",
        amountPesewas: methodTotalPesewas,
        total_amount: methodTotalPesewas,
        payment_method: method,
        // The confirmed amount is on the sale record when that holds the MoMo money, otherwise here.
        ...(method === "momo" && getMomoDetails(momoVerification, salePaymentByMethod.momo > 0 ? undefined : momoConfirmedPesewas)),
        customer_name: customer.name,
        customer_phone: cleanPhone,
        items_json: "[]",
        note: `Debt payment from ${customer.name}`,
        createdAt: now,
        updatedAt: now
      });
      for (const part of methodParts) {
        await addEvent(db.payments, {
          id: createId(),
          ...(customer?.id && { customerId: customer.id }),
          debtId: part.debtId,
          amountPesewas: part.amountPesewas,
          // Data model 1D: money paid toward older debt lowers what the person owes.
          signedAmountPesewas: -part.amountPesewas,
          paymentMethod: method,
          ...(method === "momo" && getMomoDetails(momoVerification)),
          customer_name: customer.name,
          collectionId: excessPaymentCollectionId,
          collectionType: "debt_collection",
          createdAt: now,
          updatedAt: now,
          transactionId: excessPaymentTransactionId
        });
      }
    }

    const salePaymentMethod = salePaymentByMethod.cash > 0 && salePaymentByMethod.momo > 0
      ? "split"
      : salePaymentByMethod.momo > 0 ? "momo" : salePaymentByMethod.cash > 0 ? "cash" : null;
    // Keep what each item cost and the stock the device saw inside this sale's transaction.
    const savedItems = cleanSaleItems.length
      ? await withStockAtSale(await withCostAtSale(cleanSaleItems))
      : withPriceLevel([{ name: cleanItemDescription, quantityMilli, unit: cleanUnit, total_amount: amountPesewas }], priceLevelId);
    // rules_global.invoice: the first due date stays on the sale (the invoice's Pay by), as a payment or a later
    // plan changes the debt only. A plan's is the date its start gets (planStartFrom).
    const firstDueDate = installmentPlan ? planStart?.plan.nextDueDate : dueDate;
    const transaction = {
      id: transactionId,
      ...(customer?.id && { customerId: customer.id }),
      ...(salePaymentPesewas < amountPesewas && debtResult?.id && { debtId: debtResult.id }),
      type: salePaymentPesewas < amountPesewas && debtResult?.isAddon
        ? "installment_addon"
        : salePaymentPesewas > 0 ? "installment_sale" : "sale",
      amountPesewas,
      total_amount: amountPesewas,
      payment_method: salePaymentMethod,
      cashReceivedPesewas: salePaymentByMethod.cash,
      momoReceivedPesewas: salePaymentByMethod.momo,
      ...(salePaymentByMethod.momo > 0 && getMomoDetails(momoVerification, momoConfirmedPesewas)),
      ...(salePaymentPesewas > 0 && { installmentPaymentPesewas: salePaymentPesewas }),
      paymentType: "credit",
      customer_name: customer.name,
      customer_phone: cleanPhone,
      ghanaCardNumber: cleanGhanaCardNumber,
      customerName: customer.name,
      phone: cleanPhone,
      items_json: JSON.stringify(savedItems),
      ...(priceLevelId && { priceLevelId }),
      itemDescription: cleanItemDescription,
      ...(cleanCreditReason && { creditReason: cleanCreditReason }),
      quantityMilli,
      unit: cleanUnit,
      pricePesewas: amountPesewas,
      note: cleanTransactionNote,
      ...(dueDate && !installmentPlan && { dueDate }),
      ...(firstDueDate && { firstDueDate }),
      ...(salePaymentPesewas < amountPesewas && debtResult?.isAddon && { addonAmountPesewas: amountPesewas }),
      creditSaleGrossPesewas: amountPesewas,
      creditExtendedPesewas: amountPesewas - salePaymentPesewas,
      // Data model 1D: the Owe part is what this sale adds to what the person owes (the money paid at
      // the sale is part of the sale; its payment rows carry no signed amount).
      signedAmountPesewas: amountPesewas - salePaymentPesewas,
      // The threshold as it is now, for this credit event only (rules_global.customer_proof.threshold_scope).
      signatureRequired: needsSignature(amountPesewas - salePaymentPesewas, signatureThreshold),
      createdAt: now,
      updatedAt: now
    };
    // rules_global.receipt_identity: this phone's next number, taken with the credit sale.
    const receiptNo = await takeReceiptNo(db);
    if (receiptNo) transaction.receipt_no = receiptNo;
    // rules_global.invoice: every credit sale takes its invoice number here, before its first push (the
    // server refuses a later change).
    const invoiceNo = await takeInvoiceNo(db);
    if (invoiceNo) transaction.invoice_no = invoiceNo;
    await addEvent(db.transactions, transaction);
    // The plan starts after every payment row of this sale (the payment today is in its start carry).
    if (planStart) await updateThing(db.debts, planStart.debtId, { ...planStartFrom(planStart.plan, now, createId()), updatedAt: now });
    await writeStockAfterSale(savedItems);
    // The balances, statuses and plan counts, once every record of this sale is written.
    const updatedCustomer = await refreshCustomerDebtBalance(customer);
    const remainingCustomerDebts = await getUnpaidCustomerDebts(customer.id);
    const activeInstallmentDebt = remainingCustomerDebts
      .filter((debt) => debt.isInstallmentPlan && debt.nextDueDate)
      .sort((left, right) => left.nextDueDate.localeCompare(right.nextDueDate))[0];

    return {
      customerId: updatedCustomer?.id ?? "",
      customerName: updatedCustomer?.name ?? cleanName,
      phone: updatedCustomer?.phone ?? cleanPhone,
      debtId: debtResult?.id ?? "",
      amountPesewas,
      initialPaymentPesewas,
      addedDebtPesewas: amountPesewas,
      previousDebtPesewas,
      totalDebtPesewas: updatedCustomer?.totalDebtPesewas ?? remainingCreditPesewas,
      dueDate: installmentPlan?.nextDueDate || dueDate,
      installmentPlan,
      debtAfter: activeInstallmentDebt ? getDebtState(activeInstallmentDebt) : null,
      initialPaymentParts: normalizedPaymentParts,
      transactionId,
      saleTransaction: transaction
    };
  });
}

export async function recordDebtCollection({ debtId, parts, attemptId, now = Date.now() }) {
  assertCan("take_debt_payment");
  if (!debtId) throw new TypeError("A debt is required to record a collection.");
  const { normalizedParts, totalPesewas } = normalizeCollectionParts(parts);
  // Read from the raw parts: normalizing keeps only method and amount (F1).
  const momoVerification = getMomoVerification(parts);
  // What 62 confirmed for each MoMo part (refuses a part saved for more than that).
  const confirmedByPart = normalizedParts.map((_, index) => (parts[index].paymentMethod === "momo" ? getMomoConfirmedPesewas([parts[index]]) : undefined));
  const collectionId = createId();

  // D11: the same attemptId with the same collection returns the first save, never a second one.
  return runIdempotentSave({
    db,
    tables: [db.debts, db.payments, db.transactions, db.customers],
    attemptId,
    content: { debtId, parts: normalizedParts, momoVerification, confirmedByPart },
    now
  }, async () => {
    const currentDebt = await db.debts.get(debtId);
    const currentAmount = currentDebt?.amountPesewas;
    if (!currentDebt || currentDebt.status !== "unpaid" ||
      !Number.isSafeInteger(currentAmount) || currentAmount < 0 || totalPesewas > currentAmount) {
      throw new Error("The debt changed before the payment could be recorded.");
    }

    const remainingPesewas = currentAmount - totalPesewas;
    // The debt's person, by id only (data model 1C).
    const customer = await getDebtCustomer(currentDebt);
    const customerId = customer.id;
    const customerName = customer.name ?? currentDebt.customerName ?? currentDebt.customer_name ?? "";
    const phone = currentDebt.phone || currentDebt.customer_phone || customer.phone || "";
    const debtBefore = getDebtState(currentDebt);

    // One payment row per part: each lowers what the person owes (data model 1D).
    const partRows = normalizedParts.map((part) => ({ part, paymentId: createId(), transactionId: createId() }));
    const transactionIds = partRows.map(({ transactionId }) => transactionId);
    for (const [partIndex, { part, paymentId, transactionId }] of partRows.entries()) {
      await addEvent(db.payments, {
        id: paymentId,
        customerId,
        debtId,
        amountPesewas: part.amountPesewas,
        signedAmountPesewas: -part.amountPesewas,
        paymentMethod: part.paymentMethod,
        ...(part.paymentMethod === "momo" && getMomoDetails(momoVerification, confirmedByPart[partIndex])),
        customer_name: customerName,
        collectionId,
        collectionType: "debt_collection",
        createdAt: now,
        updatedAt: now,
        transactionId
      });
    }

    // A collection only changes what is worked out from the payments (balance, status, plan counts,
    // carry, next date and the plan flag: recomputeDebtCache), so the debt's updatedAt stays. A plan it
    // pays off ends there.
    const recomputed = await recomputeDebtCache(customerId);
    const debtAfter = getDebtState(recomputed.debts.find((item) => item.id === debtId));

    for (const [partIndex, { part, paymentId, transactionId }] of partRows.entries()) {
      await addEvent(db.transactions, {
        id: transactionId,
        customerId,
        paymentId,
        debtId,
        collectionId,
        collectionType: "debt_collection",
        debtBefore,
        debtAfter,
        type: "income",
        amountPesewas: part.amountPesewas,
        total_amount: part.amountPesewas,
        payment_method: part.paymentMethod,
        ...(part.paymentMethod === "momo" && getMomoDetails(momoVerification, confirmedByPart[partIndex])),
        customer_name: customerName,
        customer_phone: phone,
        items_json: "[]",
        // A stored note keeps the full form (GH₵), as notes saved before the short screen symbol.
        note: `Debt payment from ${customerName}${remainingPesewas ? ` · ${formatGhs(remainingPesewas, SHARED_MONEY)} remaining` : ""}`,
        createdAt: now,
        updatedAt: now
      });
    }
    const updatedCustomer = recomputed.customer;
    return {
      collectionId,
      debtId,
      amountPesewas: totalPesewas,
      parts: normalizedParts,
      ...(momoVerification && getMomoDetails(momoVerification, getMomoConfirmedPesewas(parts))),
      remainingPesewas,
      // What the person owes in all after this payment (the receipt’s Still owed); the same as
      // remainingPesewas when this is their only open debt.
      personOwedPesewas: Number.isSafeInteger(updatedCustomer?.totalDebtPesewas) ? updatedCustomer.totalDebtPesewas : remainingPesewas,
      customerName,
      customerId: updatedCustomer?.id ?? customerId,
      phone,
      ghanaCardNumber: customer?.ghanaCardNumber ?? currentDebt.ghanaCardNumber ?? "",
      debtBefore,
      debtAfter,
      createdAt: now,
      undoExpiresAt: now + COLLECTION_UNDO_WINDOW_MS,
      transactionIds
    };
  });
}

export async function recordDebtPayment({ debtId, amountPesewas, paymentMethod, now = Date.now() }) {
  const result = await recordDebtCollection({
    debtId,
    parts: [{ paymentMethod, amountPesewas }],
    now
  });
  return { remainingPesewas: result.remainingPesewas };
}

export async function undoDebtCollection({ collectionId, now = Date.now() }) {
  assertCan("correct_debts");
  if (!collectionId) throw new TypeError("A collection is required to undo a payment.");

  return runTransactionWithTimeout(db, [db.debts, db.payments, db.transactions, db.customers], async () => {
    const transactions = await db.transactions.toCollection().filter((transaction) => (
      transaction.collectionId === collectionId && transaction.collectionType === "debt_collection"
    )).toArray();
    if (transactions.length === 0) throw new Error("The collection could not be found.");
    if (transactions.some((transaction) => (
      now < transaction.createdAt || now - transaction.createdAt > COLLECTION_UNDO_WINDOW_MS
    ))) {
      throw new Error("The collection can no longer be undone.");
    }
    const existingReversal = await db.transactions.toCollection().filter((transaction) => (
      transaction.reversalOfCollectionId === collectionId
    )).first();
    if (existingReversal) throw new Error("This collection has already been undone.");

    const firstTransaction = transactions[0];
    const { debtId, debtBefore, debtAfter, customer_name: customerName, customer_phone: phone } = firstTransaction;
    if (!debtId || !debtBefore || !debtAfter || transactions.some((transaction) => (
      transaction.debtId !== debtId ||
      transaction.createdAt !== firstTransaction.createdAt ||
      !isSameDebtState(transaction.debtBefore ?? {}, debtBefore) ||
      !isSameDebtState(transaction.debtAfter ?? {}, debtAfter)
    ))) {
      throw new Error("The collection history is incomplete and cannot be undone safely.");
    }

    const totalPesewas = transactions.reduce((sum, transaction) => {
      const amount = transaction.amountPesewas ?? transaction.total_amount;
      if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(sum + amount)) {
        throw new RangeError("The collection history has an invalid payment amount.");
      }
      return sum + amount;
    }, 0);
    const currentDebt = await db.debts.get(debtId);
    if (!currentDebt || !isSameDebtState(getDebtState(currentDebt), debtAfter)) {
      throw new Error("The debt changed after this payment; it cannot be undone safely.");
    }

    const customer = await getDebtCustomer(currentDebt);
    const customerId = customer.id;
    // The balance, status, plan flag and plan progress follow from the reversal records
    // (recomputeDebtCache): a plan the payment ended starts again. The debt's updatedAt stays.

    for (const transaction of transactions) {
      const amountPesewas = transaction.amountPesewas ?? transaction.total_amount;
      await addEvent(db.transactions, {
        id: createId(),
        customerId,
        debtId,
        collectionId: createId(),
        collectionType: "debt_collection_reversal",
        reversalOfCollectionId: collectionId,
        reversalOfTransactionId: transaction.id,
        // Data model 1D: a reversal is a new record with the opposite sign of the payment row it undoes.
        reversalOf: transaction.paymentId,
        signedAmountPesewas: amountPesewas,
        type: "income_reversal",
        amountPesewas,
        total_amount: amountPesewas,
        payment_method: transaction.payment_method,
        customer_name: customerName,
        customer_phone: phone,
        items_json: "[]",
        note: `Reversal of debt payment from ${customerName}`,
        createdAt: now,
        updatedAt: now
      });
    }
    const updatedCustomer = await refreshCustomerDebtBalance(customer);
    return {
      collectionId,
      debtId,
      amountPesewas: totalPesewas,
      remainingPesewas: debtBefore.amountPesewas,
      customerName,
      customerId: updatedCustomer?.id ?? customerId
    };
  });
}
