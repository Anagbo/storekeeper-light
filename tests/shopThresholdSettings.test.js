import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { getPreference, setPreference } from "../src/db/preferences.js";
import { DEFAULT_SIGNATURE_THRESHOLD_PESEWAS, signatureThresholdOf } from "../src/config/features.js";
import { DEFAULT_LARGE_AMOUNT_CONFIRM_PESEWAS, largeAmountLimitOf } from "../src/pos/largeAmount.js";

// Data model 1H-2: the signature threshold and the large-amount limit are shop settings
// (signatureThresholdPesewas, largeAmountLimitPesewas on the shop record); the build values are their
// defaults. Each credit event still stores its own signatureRequired when it is saved.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await Promise.all(["debts", "customers", "transactions", "payments", "settings", "shop"].map((name) => db.table(name).clear()));
});

test("without a shop value the build values are used", () => {
  assert.equal(signatureThresholdOf(null), DEFAULT_SIGNATURE_THRESHOLD_PESEWAS);
  assert.equal(signatureThresholdOf({ signatureThresholdPesewas: 0 }), DEFAULT_SIGNATURE_THRESHOLD_PESEWAS);
  assert.equal(signatureThresholdOf({ signatureThresholdPesewas: 2000 }), 2000);
  assert.equal(largeAmountLimitOf({}), DEFAULT_LARGE_AMOUNT_CONFIRM_PESEWAS);
  assert.equal(largeAmountLimitOf({ largeAmountLimitPesewas: "500" }), DEFAULT_LARGE_AMOUNT_CONFIRM_PESEWAS);
  assert.equal(largeAmountLimitOf({ largeAmountLimitPesewas: 50000 }), 50000);
});

test("both are shop settings, saved on the shop record", async () => {
  await setPreference("signatureThresholdPesewas", 2000);
  await setPreference("largeAmountLimitPesewas", 50000);
  assert.equal(await getPreference("signatureThresholdPesewas"), 2000);
  assert.equal(await getPreference("largeAmountLimitPesewas"), 50000);
  assert.equal(await db.settings.count(), 0);
});

test("a credit event keeps signatureRequired as the shop threshold said when it was saved", async () => {
  // GH₵30.00 is under the default threshold (GH₵50.00): no signature.
  const before = await recordManualDebt({ name: "Kofi Boateng", amountPesewas: 3000, now: 1000 });
  assert.equal(before.event.signatureRequired, false);

  await setPreference("signatureThresholdPesewas", 2000);
  const sale = await recordCreditSale({ name: "Kofi Boateng", customerId: before.customer.id, amountPesewas: 3000, now: 2000 });
  assert.equal(sale.saleTransaction.signatureRequired, true);

  // The earlier event is never changed by a later threshold.
  assert.equal((await db.transactions.get(before.event.id)).signatureRequired, false);
});
