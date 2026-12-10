import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { sharedMoney } from "./helpers/money.js";

// The note stored with a debt payment ("Debt payment from {Name} · GH₵x remaining") keeps the full
// shared form GH₵, so new notes match the ones saved before screens showed the short ₵.

after(async () => {
  db.close();
  await db.delete();
});

test("a part payment stores its remaining amount in the shared form (GH₵)", async () => {
  const { debtId } = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: Date.now() - 86_400_000 });
  const { collectionId } = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }] });
  const rows = (await db.transactions.toArray()).filter((row) => row.collectionId === collectionId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].note, `Debt payment from Ama · ${sharedMoney(3000)} remaining`);
  assert.ok(rows[0].note.includes("GH₵"), "the stored note keeps GH₵");
});
