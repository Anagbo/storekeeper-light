import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordExpense, recordSupplierPayment } from "../src/db/suppliers.js";
import { recordCashSale } from "../src/db/sales.js";
import { loadSaveModule, resetSaveModules, withSaveModule } from "../src/pos/saveModules.js";
import { getSupplierBalances } from "../src/utils/suppliers.js";
import { supplier } from "./helpers/builders.js";

const tables = [db.suppliers, db.transactions];

before(async () => {
  await db.open();
});

beforeEach(async () => {
  await Promise.all(tables.map((table) => table.clear()));
});

after(async () => {
  db.close();
  await db.delete();
});

async function addSupplier() {
  await db.suppliers.add(supplier({ id: "supplier-1", name: "Market Wholesale", createdAt: 1, updatedAt: 1 }));
  return "supplier-1";
}

// Data model 1D: a supplier is found by id only. Two suppliers may share a name; a new supplier on 45 is
// always a new record, and each balance stays with its own id.
test("two suppliers with the same name stay two suppliers, each with its own balance", async () => {
  const first = await recordExpense({ amountPesewas: 10000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Market Wholesale" }, payBy: "2099-01-01", now: 1 });
  const second = await recordExpense({ amountPesewas: 3000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "market wholesale " }, payBy: "2099-01-02", now: 2 });
  assert.notEqual(first.supplierId, second.supplierId, "a new supplier is never matched by name");
  assert.equal(await db.suppliers.count(), 2);

  // Paying one by id leaves the other untouched.
  await recordSupplierPayment({ supplierId: first.supplierId, amountPesewas: 4000, now: 3 });
  const balances = getSupplierBalances(await db.transactions.toArray(), await db.suppliers.toArray());
  const byId = Object.fromEntries(balances.map((row) => [row.id, row.balancePesewas]));
  assert.deepEqual(byId, { [first.supplierId]: 6000, [second.supplierId]: 3000 });

  // Picking an existing one passes its id: the expense goes to that supplier only.
  const third = await recordExpense({ amountPesewas: 500, paidAmountPesewas: 0, category: "stock", supplierId: second.supplierId, now: 4 });
  assert.equal(third.supplierId, second.supplierId);
  assert.equal(await db.suppliers.count(), 2);
});

// A1: PosApp's money-spent saves (withSaveModule) with the module loaded open their transaction at
// once, so an expense and a supplier payment fired together with a cash sale keep the order started.
test("an expense, a supplier payment and a cash sale started together are saved once each, in the order started", async () => {
  resetSaveModules();
  await loadSaveModule("suppliers");
  const supplierId = await addSupplier();
  await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 0, category: "stock", supplierId, now: 1 });
  const order = [];
  const seen = (_key, record) => { order.push(record.id); };
  db.transactions.hook("creating", seen);
  let results;
  try {
    results = await Promise.all([
      withSaveModule("suppliers", ({ recordExpense: save }) => save({ amountPesewas: 1200, paidAmountPesewas: 1200, category: "rent", paidWith: "cash", now: 2 })),
      withSaveModule("suppliers", ({ recordSupplierPayment: pay }) => pay({ supplierId, amountPesewas: 2000, paidWith: "momo", now: 3 })),
      recordCashSale({ amountPesewas: 700, now: 4 })
    ]);
  } finally {
    db.transactions.hook("creating").unsubscribe(seen);
  }
  assert.deepEqual(order, results.map((record) => record.id));
  const saved = await db.transactions.bulkGet(order);
  assert.deepEqual(saved.map((record) => [record.type, record.amountPesewas]), [["expense", 1200], ["supplier_payment", 2000], ["sale", 700]]);
  assert.equal(await db.transactions.count(), 4);
  const [balance] = getSupplierBalances(await db.transactions.toArray(), await db.suppliers.toArray());
  assert.equal(balance.balancePesewas, 3000);
});

test("concurrent supplier payments cannot exceed the payable balance", async () => {
  const supplierId = await addSupplier();
  await recordExpense({
    amountPesewas: 10000,
    paidAmountPesewas: 0,
    category: "stock",
    supplierId,
    now: 1
  });

  const results = await Promise.allSettled([
    recordSupplierPayment({ supplierId, amountPesewas: 7000, now: 2 }),
    recordSupplierPayment({ supplierId, amountPesewas: 7000, now: 3 })
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);

  const [supplier] = getSupplierBalances(
    await db.transactions.toArray(),
    await db.suppliers.toArray()
  );
  assert.equal(supplier.balancePesewas, 3000);
  const transactions = await db.transactions.toArray();
  assert.equal(transactions.filter((transaction) => transaction.type === "supplier_payment").length, 1);
  assert.equal(
    transactions.filter((transaction) => transaction.type === "supplier_payment")
      .reduce((sum, transaction) => sum + transaction.amountPesewas, 0),
    7000
  );
});

test("a supplier payment racing a new payable reconciles both committed operations", async () => {
  const supplierId = await addSupplier();
  await recordExpense({
    amountPesewas: 10000,
    paidAmountPesewas: 0,
    category: "stock",
    supplierId,
    now: 10
  });

  const results = await Promise.all([
    recordSupplierPayment({ supplierId, amountPesewas: 8000, now: 11 }),
    recordExpense({
      amountPesewas: 5000,
      paidAmountPesewas: 0,
      category: "stock",
      supplierId,
      now: 12
    })
  ]);
  assert.equal(results.length, 2);

  const transactions = await db.transactions.toArray();
  const [supplier] = getSupplierBalances(transactions, await db.suppliers.toArray());
  assert.equal(supplier.balancePesewas, 7000);
  assert.equal(
    transactions.filter((transaction) => transaction.type === "expense")
      .reduce((sum, transaction) => sum + transaction.owedAmountPesewas, 0) -
      transactions.filter((transaction) => transaction.type === "supplier_payment")
        .reduce((sum, transaction) => sum + transaction.amountPesewas, 0),
    supplier.balancePesewas
  );
});

test("a failed expense transaction rolls back its newly created supplier", async () => {
  const originalAdd = db.transactions.add;
  db.transactions.add = async () => { throw new Error("forced expense write failure"); };
  try {
    await assert.rejects(recordExpense({
      amountPesewas: 10000,
      paidAmountPesewas: 4000,
      category: "stock",
      newSupplier: { name: "Market Wholesale", phone: "0241234567" },
      now: 4
    }), /forced expense write failure/);
  } finally {
    db.transactions.add = originalAdd;
  }

  assert.equal(await db.suppliers.count(), 0);
  assert.equal(await db.transactions.count(), 0);
});

test("a failed new-supplier write leaves no expense transaction", async () => {
  const originalAdd = db.suppliers.add;
  db.suppliers.add = async () => { throw new Error("forced supplier write failure"); };
  try {
    await assert.rejects(recordExpense({
      amountPesewas: 10000,
      paidAmountPesewas: 4000,
      category: "stock",
      newSupplier: { name: "Market Wholesale" },
      now: 5
    }), /forced supplier write failure/);
  } finally {
    db.suppliers.add = originalAdd;
  }

  assert.equal(await db.suppliers.count(), 0);
  assert.equal(await db.transactions.count(), 0);
});

test("a failed supplier payment write leaves the payable unchanged", async () => {
  const supplierId = await addSupplier();
  await recordExpense({
    amountPesewas: 10000,
    paidAmountPesewas: 0,
    category: "stock",
    supplierId,
    now: 6
  });
  const before = await db.transactions.toArray();
  const originalAdd = db.transactions.add;
  db.transactions.add = async () => { throw new Error("forced payment write failure"); };
  try {
    await assert.rejects(recordSupplierPayment({
      supplierId,
      amountPesewas: 3000,
      now: 7
    }), /forced payment write failure/);
  } finally {
    db.transactions.add = originalAdd;
  }

  assert.deepEqual(await db.transactions.toArray(), before);
});
