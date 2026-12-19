import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { salesBySeller } from "../src/pos/myMoneyBreakdowns.js";
import { sellerView } from "../src/pos/sellerView.js";
import { sale } from "./helpers/builders.js";

// The counting behind Sales by seller on Customers and sellers (rules_global.group_c point 3), by hand.

const LABELS = { you: "You", anotherPerson: "Another person", notRecorded: "Name not recorded" };
const NAMES = new Map([["s-ama", "Ama"], ["s-kofi", "Kofi"]]);
const view = (records, names = NAMES) => sellerView(records, { ownerId: "owner-1", names, ...LABELS });
const figures = (result) => result.rows.map(({ name, count, pesewas, undoneSales = 0, undonePayments = 0 }) => [name, count, pesewas, undoneSales, undonePayments]);

const sold = (id, amountPesewas, fields) => ({ ...sale({ amountPesewas }), id, ...fields });
const paid = (id, collectionId, fields) => ({
  id, collectionId, type: "income", collectionType: "debt_collection", amountPesewas: 300, total_amount: 300,
  payment_method: "cash", items_json: "[]", createdAt: 1, ...fields
});
// The reversal carries the person who undid it.
const undone = (record, id = `undo-${record.id}`) => ({
  id, type: "income_reversal", reversalOfTransactionId: record.id, amountPesewas: record.amountPesewas,
  total_amount: record.amountPesewas, actorId: "owner-1", createdAt: 2
});

test("two sellers: counts and amounts are salesBySeller's; an undone sale is the seller's, not the undoer's", () => {
  const mine = sold("own", 5000, { actorId: "owner-1" });
  const ama = sold("ama", 4000, { actorId: "shared", soldBy: "s-ama" });
  const amaUndone = sold("ama-undone", 9000, { actorId: "shared", soldBy: "s-ama" });
  const kofi = sold("kofi", 2000, { actorId: "shared", soldBy: "s-kofi" });
  const records = [mine, ama, amaUndone, kofi, undone(amaUndone)];
  assert.deepEqual(figures(view(records)), [["You", 1, 5000, 0, 0], ["Ama", 1, 4000, 1, 0], ["Kofi", 1, 2000, 0, 0]]);
  const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
  for (const key of ["pesewas", "count"]) assert.equal(total(view(records).rows, key), total(salesBySeller(records), key), key);
});

test("a reversed collection is counted once, to who took the payment", () => {
  const cash = paid("cash", "c-1", { soldBy: "s-kofi" });
  const momo = paid("momo", "c-1", { soldBy: "s-kofi", payment_method: "momo" });
  const records = [sold("own", 5000, { actorId: "owner-1" }), sold("kofi", 2000, { soldBy: "s-kofi" }), cash, momo, undone(cash), undone(momo)];
  assert.deepEqual(figures(view(records)), [["You", 1, 5000, 0, 0], ["Kofi", 1, 2000, 0, 1]]);
});

test("a seller with only undone sales and payments keeps a row, at 0", () => {
  const only = sold("ama-undone", 9000, { soldBy: "s-ama" });
  const payment = paid("p", "c-2", { actorId: "s-kofi" });
  const records = [sold("own", 5000, { actorId: "owner-1" }), only, payment, undone(only), undone(payment)];
  const result = view(records);
  assert.deepEqual(figures(result), [["You", 1, 5000, 0, 0], ["Ama", 0, 0, 1, 0], ["Kofi", 0, 0, 0, 1]]);
  assert.equal(result.nameCount, 3);
});

test("a sale made while locked is the owner's, so under You; a removed person is Another person, with what was undone", () => {
  // A locked phone saves as the owner's account, with no soldBy.
  const locked = sold("locked", 700, { actorId: "owner-1" });
  const gone = sold("gone", 800, { soldBy: "s-gone" });
  const goneUndone = sold("gone-undone", 100, { soldBy: "s-gone" });
  const lost = sold("lost-undone", 100, { soldBy: "s-lost" });
  const result = view([locked, gone, goneUndone, lost, undone(goneUndone), undone(lost)]);
  assert.deepEqual(figures(result), [["You", 1, 700, 0, 0], ["Another person", 1, 800, 2, 0]]);
  assert.equal(result.nameCount, 2);
});

test("a removed person with nothing left but an undone sale still shows as Another person", () => {
  const only = sold("gone-undone", 100, { soldBy: "s-gone" });
  assert.deepEqual(figures(view([sold("own", 700, { actorId: "owner-1" }), only, undone(only)])), [["You", 1, 700, 0, 0], ["Another person", 0, 0, 1, 0]]);
});

test("an undone sale of another period counts nowhere", () => {
  const earlier = sold("earlier", 9000, { soldBy: "s-ama" });
  assert.deepEqual(figures(view([sold("own", 700, { actorId: "owner-1" }), undone(earlier)])), [["You", 1, 700, 0, 0]]);
});

test("a record that does not add up is left out and reported", () => {
  const bad = sold("bad", 900, { soldBy: "s-ama", cashReceivedPesewas: 1, momoReceivedPesewas: 0 });
  const badPayment = paid("bad-payment", "c-3", { soldBy: "s-ama", amountPesewas: -5 });
  const result = view([sold("own", 700, { actorId: "owner-1" }), bad, badPayment]);
  assert.deepEqual(figures(result), [["You", 1, 700, 0, 0]]);
  assert.deepEqual([result.uncountedSales, result.uncountedRecords], [1, 1]);
});
