import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { test } from "node:test";
import { getFinancialTransactions, summarizePosMoney } from "../src/lib/money.js";
import { bestCustomers } from "../src/pos/bestCustomers.js";
import { sale } from "./helpers/builders.js";

// The counting behind Customers who paid you most (rules_global.group_c point 4), worked out by hand. The
// records have the shapes recordCreditSale, recordDebtCollection, undoDebtCollection and recordManualDebt write.

const NAMES = new Map([["c-ama", "Ama"], ["c-kofi", "Kofi"], ["c-esi", "Esi"]]);
const PHONE = "0244123456";
let ids = 0;
const nextId = (prefix) => `${prefix}-${ids += 1}`;

function credit(customerId, { cash = 0, momo = 0, owe = 0, createdAt = 100, ...more }) {
  const amountPesewas = cash + momo + owe;
  return {
    ...sale({ amountPesewas, createdAt, paymentType: "credit" }), id: nextId("sale"), customerId, customer_phone: PHONE, phone: PHONE,
    type: cash + momo > 0 ? "installment_sale" : "sale", payment_method: momo > 0 ? "momo" : "cash",
    cashReceivedPesewas: cash, momoReceivedPesewas: momo, creditExtendedPesewas: owe, signedAmountPesewas: owe, ...more
  };
}
const paid = (customerId, amountPesewas, more = {}) => ({
  id: nextId("paid"), collectionId: nextId("collection"), collectionType: "debt_collection", type: "income", customerId, customer_phone: PHONE,
  amountPesewas, total_amount: amountPesewas, payment_method: "cash", items_json: "[]", note: "Debt payment from someone", createdAt: 200, ...more
});
const undo = (record, createdAt = 300) => ({
  id: nextId("undo"), type: "income_reversal", customerId: record.customerId, reversalOfTransactionId: record.id, reversalOfCollectionId: record.collectionId,
  collectionId: nextId("collection"), collectionType: "debt_collection_reversal", signedAmountPesewas: record.amountPesewas,
  amountPesewas: record.amountPesewas, total_amount: record.amountPesewas, payment_method: "cash", createdAt
});
const refund = (amountPesewas, more = {}) => ({
  id: nextId("refund"), type: "expense", category: "refund", amountPesewas, total_amount: amountPesewas, payment_method: "cash", createdAt: 250, ...more
});
const list = (records, names = NAMES) => bestCustomers(records, names).rows.map(({ name, pesewas, lastVisitAt }) => [name, pesewas, lastVisitAt]);

test("the cash and MoMo parts of credit sales plus payments, biggest first; what is owed is not counted", () => {
  assert.deepEqual(list([
    credit("c-ama", { cash: 1_000, momo: 500, owe: 9_000 }),
    credit("c-kofi", { cash: 2_000, owe: 100 }),
    paid("c-kofi", 300),
    paid("c-ama", 700, { payment_method: "momo", createdAt: 150 })
  ]), [["Kofi", 2_300, 200], ["Ama", 2_200, 150]]);
});

test("a sale all on credit: nothing paid, so not listed; with a payment it still is their last visit", () => {
  assert.deepEqual(list([credit("c-ama", { owe: 5_000 })]), []);
  assert.deepEqual(list([paid("c-ama", 400), credit("c-ama", { owe: 5_000, createdAt: 260 })]), [["Ama", 400, 260]]);
});

test("the same money goes by name", () => {
  assert.deepEqual(list([paid("c-kofi", 500), paid("c-esi", 500), paid("c-ama", 500)]).map(([name]) => name), ["Ama", "Esi", "Kofi"]);
});

test("an undone collection is taken off, both its parts, and is no visit", () => {
  const collectionId = "split";
  const cash = paid("c-ama", 600, { collectionId, createdAt: 280 });
  const momo = paid("c-ama", 400, { collectionId, payment_method: "momo", createdAt: 280 });
  const reversals = [undo(cash), undo(momo)];
  assert.deepEqual(list([paid("c-ama", 50), cash, momo, ...reversals]), [["Ama", 50, 200]]);
  assert.deepEqual(list([cash, momo, ...reversals]), [], "nothing left: not listed");
});

test("the undo of a payment of another period takes nothing off this one", () => {
  assert.deepEqual(list([paid("c-ama", 900), undo(paid("c-ama", 5_000, { createdAt: 1 }))]), [["Ama", 900, 200]]);
});

test("a refund is not taken off, and is no visit", () => {
  assert.deepEqual(list([paid("c-ama", 900), refund(400), refund(300, { customerId: "c-ama" })]), [["Ama", 900, 200]]);
});

test("what is paid above the sale is its own payment record, counted once", () => {
  // 50.00 of goods, 80.00 handed over: 50.00 is on the sale, 30.00 went to the older debt.
  const records = [credit("c-ama", { cash: 5_000, createdAt: 200 }), paid("c-ama", 3_000)];
  assert.deepEqual(list(records), [["Ama", 8_000, 200]]);
});

test("an installment add-on, and the part paid at an Add to debt", () => {
  const added = { type: "manual_debt", id: "added", debtId: "d-1", customerId: "c-kofi", amountPesewas: 0, total_amount: 0, creditExtendedPesewas: 2_000, createdAt: 290 };
  assert.deepEqual(list([
    credit("c-ama", { type: "installment_addon", cash: 1_500, owe: 2_500, addonAmountPesewas: 4_000 }),
    added,
    paid("c-kofi", 600, { collectionId: undefined, collectionType: undefined, paymentKind: "paid_when_added", debtId: "d-1", createdAt: 290 })
  ]), [["Ama", 1_500, 100], ["Kofi", 600, 290]]);
});

test("only an old debt paid in the period: listed", () => {
  assert.deepEqual(list([paid("c-esi", 12_000)]), [["Esi", 12_000, 200]]);
});

test("two customers with one name are two rows", () => {
  const names = new Map([["c-1", "Ama Mensah"], ["c-2", "Ama Mensah"]]);
  const { rows } = bestCustomers([paid("c-1", 100), paid("c-2", 900)], names);
  assert.deepEqual(rows.map(({ customerId, name, pesewas }) => [customerId, name, pesewas]), [["c-2", "Ama Mensah", 900], ["c-1", "Ama Mensah", 100]]);
});

test("a sale with no customer is not listed; a customer who is not on this phone is passed over", () => {
  assert.deepEqual(list([sale({ amountPesewas: 99_000 }), paid("c-gone", 5_000), paid("c-ama", 100)]), [["Ama", 100, 200]]);
  assert.deepEqual(bestCustomers([], NAMES), { rows: [], uncountedSales: 0, uncountedRecords: 0 });
});

test("records of customers that do not add up are left out and counted; others are not this card's", () => {
  const result = bestCustomers([
    paid("c-ama", 100),
    credit("c-ama", { cash: 900, owe: 100, creditExtendedPesewas: 5 }),
    paid("c-kofi", -700),
    { ...sale({ amountPesewas: 900 }), cashReceivedPesewas: 1 },
    refund(-5)
  ], NAMES);
  assert.deepEqual(result.rows.map(({ name, pesewas }) => [name, pesewas]), [["Ama", 100]]);
  assert.deepEqual([result.uncountedSales, result.uncountedRecords], [1, 1]);
});

test("a row has an id, a name, an amount and a date: no phone number", () => {
  const { rows } = bestCustomers([credit("c-ama", { cash: 100, owe: 50 }), paid("c-ama", 100)], NAMES);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["customerId", "lastVisitAt", "name", "pesewas"]);
  assert.equal(JSON.stringify(rows).includes(PHONE), false);
});

test("the edges of the period: 00:00 is in it, 23:59:59 is in it, the moment after is not", async () => {
  const database = new Dexie("best-customers-edges");
  database.version(1).stores({ transactions: "id, type, createdAt" });
  const at = (text) => new Date(text).getTime();
  await database.transactions.bulkAdd([
    paid("c-ama", 1, { createdAt: at("2026-12-17T23:59:59.999") }),
    paid("c-ama", 10, { createdAt: at("2026-12-18T00:00:00") }),
    paid("c-ama", 100, { createdAt: at("2026-12-18T23:59:00") }),
    paid("c-ama", 1_000, { createdAt: at("2026-12-18T23:59:59.999") }),
    paid("c-ama", 10_000, { createdAt: at("2026-12-19T00:00:00") })
  ]);
  const records = await getFinancialTransactions({ start: at("2026-12-18T00:00:00"), end: at("2026-12-19T00:00:00") }, database);
  assert.deepEqual(list(records), [["Ama", 1_110, at("2026-12-18T23:59:59.999")]]);
  database.close();
});

// Random shops. What each customer paid is added up here as the records are made, apart from the app's code;
// then the rows with the walk-in sales must be the whole Money in of the period.
test("random shops: each row is what was paid, and the rows are the customers' part of Money in", () => {
  let seed = 11;
  const random = (below) => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
  for (let shop = 0; shop < 60; shop += 1) {
    const names = new Map(Array.from({ length: 1 + random(8) }, (_, index) => [`c-${index}`, `Customer ${index % 5}`]));
    const expected = new Map();
    const add = (id, pesewas) => expected.set(id, (expected.get(id) ?? 0) + pesewas);
    const records = [];
    let walkIn = 0;
    for (let index = 0; index < 60; index += 1) {
      const id = `c-${random(names.size)}`;
      const amount = 1 + random(50_000);
      const kind = random(6);
      if (kind === 0) {
        records.push(sale({ amountPesewas: amount }));
        walkIn += amount;
      } else if (kind === 1) {
        const [cash, momo] = [random(3) * 100, random(3) * 70];
        records.push(credit(id, { cash, momo, owe: amount }));
        add(id, cash + momo);
      } else if (kind === 2) records.push(refund(amount));
      else {
        const record = paid(id, amount);
        records.push(record);
        if (kind === 3) records.push(undo(record));
        else add(id, amount);
      }
    }
    const { rows } = bestCustomers(records, names);
    const listed = [...expected].filter(([, pesewas]) => pesewas > 0).sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(rows.map(({ customerId, pesewas }) => [customerId, pesewas]).sort(([a], [b]) => a.localeCompare(b)), listed, `shop ${shop}`);
    for (let index = 1; index < rows.length; index += 1) assert.ok(rows[index - 1].pesewas >= rows[index].pesewas, `shop ${shop}: biggest first`);
    assert.equal(rows.reduce((sum, row) => sum + row.pesewas, walkIn), summarizePosMoney(records).moneyIn, `shop ${shop}: Money in`);
  }
});
