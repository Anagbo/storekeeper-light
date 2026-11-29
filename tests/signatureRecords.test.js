import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { attachSignature, getSignature, signCreditEvent } from "../src/db/signatures.js";
import { needsSignature } from "../src/config/features.js";
import { BACKUP_FORMAT_VERSION, BackupVersionError, buildBackup, importDatabaseFromJson, OLDER_BACKUP_MESSAGE } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { loadCustomerHistory } from "../src/utils/loadCustomerDebtHistory.js";

// Data model 1D, step 2: a signature is its own record (signatures table, an event: immutable and
// attach-once). Whether a credit needs one is decided when it is saved (signatureRequired, on the credit
// event and on its debt), by the credit event's own amount and the threshold (today's rule: per credit
// event, never the running total).

const STROKES = [[[100, 200], [150, 260], [220, 300]]];
const file = (backup) => ({ text: async () => JSON.stringify(backup) });

beforeEach(async () => {
  await Promise.all(["debts", "customers", "transactions", "payments", "settings", "signatures"].map((name) => db.table(name).clear()));
});
after(async () => {
  db.close();
  await db.delete();
});

test("attach once: the first signature is saved, a second one for the same credit is refused", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  const first = await signCreditEvent({ transactionId: sale.transactionId, strokes: STROKES, now: 2000 });
  assert.equal(first.targetId, sale.transactionId);
  await assert.rejects(signCreditEvent({ transactionId: sale.transactionId, strokes: STROKES, now: 3000 }), /already signed/);
  // The database refuses a second record for the same target too (unique [targetType+targetId]).
  await assert.rejects(db.signatures.add({ ...first, id: "second" }));
  assert.equal(await db.signatures.count(), 1);
  assert.equal((await getSignature("transaction", sale.transactionId)).createdAt, 2000);
});

test("signatureRequired is decided at save from the credit event's own amount, on the event and on its debt", async () => {
  const small = await recordCreditSale({ name: "Kofi", amountPesewas: 4999, now: 1000 });
  const smallEvent = await db.transactions.get(small.transactionId);
  assert.equal(smallEvent.signatureRequired, false);
  assert.equal((await db.debts.get(small.debtId)).signatureRequired, false);
  // A second credit on the same open debt: its own amount decides, never the running total (4999 + 4999).
  const second = await recordCreditSale({ customerId: small.customerId, name: "Kofi", amountPesewas: 4999, now: 2000 });
  assert.equal((await db.transactions.get(second.transactionId)).signatureRequired, false);
  assert.equal((await db.debts.get(small.debtId)).signatureRequired, false);
  // A big one on the same debt: that event needs one, and so does the debt from now on.
  const big = await recordCreditSale({ customerId: small.customerId, name: "Kofi", amountPesewas: 5000, now: 3000 });
  assert.equal((await db.transactions.get(big.transactionId)).signatureRequired, true);
  assert.equal((await db.debts.get(small.debtId)).signatureRequired, true);
  // The Owe part only: GH₵80.00 with GH₵40.00 paid today is a GH₵40.00 credit.
  const split = await recordCreditSale({ name: "Esi", amountPesewas: 8000, initialPaymentPesewas: 4000, now: 4000 });
  assert.equal((await db.transactions.get(split.transactionId)).signatureRequired, false);
  const { event } = await recordManualDebt({ name: "Yaw", amountPesewas: 7000, now: 5000 });
  assert.equal(event.signatureRequired, true);
});

test("a small credit is never flagged and cannot be signed; a big unsigned one is flagged until it is signed", async () => {
  const small = await recordCreditSale({ name: "Kofi", amountPesewas: 800, now: 1000 });
  const big = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 2000 });
  await assert.rejects(signCreditEvent({ transactionId: small.transactionId, strokes: STROKES }), /does not need a signature/);
  assert.equal(await db.signatures.count(), 0);

  let report = await checkLedgerConsistency();
  assert.deepEqual(report.flags.map((flag) => [flag.code, flag.recordId, flag.debtId]), [["signature_missing", big.transactionId, big.debtId]]);
  assert.equal(report.flags.length, 1, "the small credit is not flagged");

  await signCreditEvent({ transactionId: big.transactionId, strokes: STROKES });
  report = await checkLedgerConsistency();
  assert.deepEqual(report.flags, []);
});

test("a threshold change never changes old credits: the stored decision is what every reader uses", async () => {
  const old = await recordCreditSale({ name: "Kofi", amountPesewas: 4000, now: 1000 });
  const signedOld = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 2000 });
  await signCreditEvent({ transactionId: signedOld.transactionId, strokes: STROKES });
  // The threshold is later lowered to GH₵30.00 and then raised to GH₵100.00.
  assert.equal(needsSignature(4000, 3000), true);
  assert.equal(needsSignature(6000, 10000), false);
  // The GH₵40.00 credit was saved under GH₵50.00: still not needed, not flagged, no Signature row.
  const oldRow = (await loadCustomerHistory(old.customerId)).events.find((row) => row.transactionId === old.transactionId);
  assert.deepEqual([oldRow.signatureRequired, oldRow.signed], [false, false]);
  await assert.rejects(signCreditEvent({ transactionId: old.transactionId, strokes: STROKES }), /does not need a signature/);
  // The signed GH₵60.00 credit stays signed whatever the threshold is now.
  const signedRow = (await loadCustomerHistory(signedOld.customerId)).events.find((row) => row.transactionId === signedOld.transactionId);
  assert.deepEqual([signedRow.signatureRequired, signedRow.signed], [true, true]);
  assert.deepEqual((await checkLedgerConsistency()).flags, []);
});

test("the signature shows on the debt's history (29, 43) and on the record shown to the customer (73)", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  const before = (await loadCustomerHistory(sale.customerId)).events.find((row) => row.transactionId === sale.transactionId);
  assert.equal(before.signed, false);
  await signCreditEvent({ transactionId: sale.transactionId, strokes: STROKES, now: 2000 });
  // 29, 43 and 73 all read the history rows from loadCustomerHistory (tests/customerRecord73.test.js
  // renders 73 with Signed ✓ from a signatures record).
  const row = (await loadCustomerHistory(sale.customerId)).events.find((item) => item.transactionId === sale.transactionId);
  assert.equal(row.signed, true);
  assert.deepEqual(row.signature.strokes, STROKES);
  assert.equal(row.signature.amountPesewas, 6000);
  // Another person's history never shows it.
  const other = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 3000 });
  const otherRow = (await loadCustomerHistory(other.customerId)).events.find((item) => item.transactionId === other.transactionId);
  assert.equal(otherRow.signed, false);
});

test("a debt can be a signature target when it needed one", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  const signature = await attachSignature({ targetType: "debt", targetId: sale.debtId, strokes: STROKES, now: 2000 });
  assert.equal(signature.targetType, "debt");
  assert.equal(signature.customerId, sale.customerId);
  await assert.rejects(attachSignature({ targetType: "debt", targetId: sale.debtId, strokes: STROKES }), /already signed/);
  const small = await recordCreditSale({ name: "Kofi", amountPesewas: 800, now: 3000 });
  await assert.rejects(attachSignature({ targetType: "debt", targetId: small.debtId, strokes: STROKES }), /does not need a signature/);
});

test("backup round trip: signatures go out in their own table and come back; an older backup is refused clearly", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  await signCreditEvent({ transactionId: sale.transactionId, strokes: STROKES, now: 2000 });
  const backup = await buildBackup();
  assert.equal(backup.formatVersion, BACKUP_FORMAT_VERSION);
  const saved = await db.signatures.toArray();
  assert.deepEqual(backup.data.signatures, saved);

  await Promise.all(["debts", "customers", "transactions", "payments", "signatures"].map((name) => db.table(name).clear()));
  const result = await importDatabaseFromJson(file(backup));
  assert.equal(result.signaturesLeftOut, 0);
  assert.deepEqual(await db.signatures.toArray(), saved);

  // A version 2 file (signatures as fields on the transaction) is refused before anything is written.
  await db.signatures.clear();
  const error = await importDatabaseFromJson(file({ ...backup, formatVersion: 2 })).catch((caught) => caught);
  assert.ok(error instanceof BackupVersionError);
  assert.equal(error.message, OLDER_BACKUP_MESSAGE);
  assert.equal(await db.signatures.count(), 0);
});

test("restore leaves out a signature for a credit that did not need one", async () => {
  const big = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  const small = await recordCreditSale({ name: "Kofi", amountPesewas: 800, now: 2000 });
  await signCreditEvent({ transactionId: big.transactionId, strokes: STROKES, now: 3000 });
  const backup = await buildBackup();
  backup.data.signatures.push({ ...backup.data.signatures[0], id: "forged", targetId: small.transactionId, customerId: small.customerId });
  await Promise.all(["debts", "customers", "transactions", "payments", "signatures"].map((name) => db.table(name).clear()));
  const result = await importDatabaseFromJson(file(backup));
  assert.equal(result.signaturesLeftOut, 1);
  assert.equal(await getSignature("transaction", small.transactionId), null);
  assert.ok(await getSignature("transaction", big.transactionId));
});
