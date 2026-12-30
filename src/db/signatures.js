import { db as defaultDb } from "./db.js";
import { addEvent } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { getCreditEventAmountPesewas, getCreditReason, isCreditEvent } from "../lib/creditReason.js";
import { findSignature, isValidSignature, SIGNATURE_TARGET_TYPES, thinSignature } from "../lib/signature.js";

export const ALREADY_SIGNED_MESSAGE = "This credit is already signed.";
export const NOT_REQUIRED_MESSAGE = "This credit does not need a signature.";

// The record a signature is for: a credit event (transactions) or a debt.
async function getTarget(database, targetType, targetId) {
  if (!targetId) return null;
  if (targetType === "transaction") {
    const record = await database.transactions.get(targetId);
    return isCreditEvent(record) ? record : null;
  }
  return (await database.debts.get(targetId)) ?? null;
}

// Done on 72 (data model 1D): a new signatures record, an event (immutable, attach-once). The credit
// event itself is never edited. Refused when the target already has a signature, and when the target
// did not need one when it was saved (signatureRequired is decided then, so a later threshold change
// never makes an old credit need or not need a signature). The amount and the reason are a snapshot
// of the credit as it was when the customer signed.
export async function attachSignature({ targetType = "transaction", targetId, strokes, now = Date.now() }, database = defaultDb) {
  assertCan("manage_customers");
  if (!SIGNATURE_TARGET_TYPES.has(targetType)) throw new TypeError("A signature needs a debt or a credit to sign.");
  const thinned = thinSignature(strokes);
  if (!isValidSignature(thinned)) throw new TypeError("Draw a signature first.");
  return runTransactionWithTimeout(database, [database.transactions, database.debts, database.signatures], async () => {
    const target = await getTarget(database, targetType, targetId);
    if (!target) throw new Error("This credit could not be found.");
    if (target.signatureRequired !== true) throw new Error(NOT_REQUIRED_MESSAGE);
    const existing = await database.signatures.where("[targetType+targetId]").equals([targetType, targetId]).first();
    if (existing) throw new Error(ALREADY_SIGNED_MESSAGE);
    const record = {
      targetType,
      targetId,
      customerId: target.customerId,
      method: "drawn",
      source: "device",
      strokes: thinned,
      amountPesewas: targetType === "transaction" ? getCreditEventAmountPesewas(target) : (target.amountPesewas ?? 0),
      reason: targetType === "transaction" ? getCreditReason(target) : "",
      createdAt: now
    };
    await addEvent(database.signatures, record);
    return record;
  });
}

// 72 signs one credit event.
export function signCreditEvent({ transactionId, strokes, now = Date.now() }, database = defaultDb) {
  return attachSignature({ targetType: "transaction", targetId: transactionId, strokes, now }, database);
}

// The signature of one target, or null.
export async function getSignature(targetType, targetId, database = defaultDb) {
  if (!targetId) return null;
  const records = await database.signatures.where("[targetType+targetId]").equals([targetType, targetId]).toArray();
  return findSignature(records, targetType, targetId);
}
