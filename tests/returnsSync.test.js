import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { addEvent, requeueRejected } from "../src/db/envelope.js";
import { createProduct } from "../src/db/products.js";
import { recountReturn } from "../src/db/refusedReturns.js";
import { recordStockArrived } from "../src/db/stock.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { applyPullPage, pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { toWire } from "../src/sync/wire.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { saleLine } from "./helpers/builders.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Returns (2.5.0) between two phones of one shop: what is on hand and what is owed after a push, a pull, a refusal.
const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const NAMES = ["returns-owner", "returns-second"];
let owner;
let second;
let server;
let bread;
let sold;

async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

async function push(database, send = server.send) {
  const result = await pushOnce(SHOP, { send, database });
  assert.equal(result.error, undefined);
  return result;
}
async function pull(database) {
  assert.equal((await pullOnce(SHOP, { fetchPage: server.fetchPageAs("owner"), database })).error, undefined);
}
const refuse = async (body) => ({ acceptedIds: [], rejected: body.events.map(({ id }) => ({ id, reason: "invalid" })), cursor: 0 });

// On hand of the bread, what Ama owes on the debt and in all, and the payments her plan still needs.
async function figures(database) {
  const debt = await database.debts.get(sold.debtId);
  const customer = await database.customers.get(sold.customerId);
  assert.equal(customer.totalDebtPesewas, debt.amountPesewas);
  return [(await database.products.get(bread.id)).onHandMilli, debt.amountPesewas, debt.installmentsRemaining];
}

const save = (database, record) => on(database, async () => {
  await addEvent(database.transactions, record);
  await recountReturn(record, database);
  return record;
});
const giveBack = (database, { quantity = 2, now = Date.now() } = {}) => save(database, returnRecord({
  sale: sold, offDebtPesewas: quantity * 1200, now,
  lines: [{ lineIndex: 0, productId: bread.id, quantityMilli: quantity * 1000, refundPesewas: quantity * 1200, destination: "shelf" }]
}));

// Ten breads came in; Ama took six on credit, 72.00, to pay 12.00 a week. Both phones know.
beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  [owner, second] = NAMES.map((name) => Object.assign(createShopDatabase(SHOP, { name }), { deviceId: `device-${name}` }));
  for (const database of [owner, second]) await database.open();
  server = createFakeServer({ shops: [SHOP] });
  resetServerAwake();
  await on(owner, async () => {
    bread = await createProduct({ name: "Bread", pricePesewas: 1200, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 0 } });
    await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 10_000 }] });
    const { transactionId } = await recordCreditSale({
      amountPesewas: 7200, name: "Ama", installmentPlan: { isInstallmentPlan: true, installmentAmount: 1200, frequency: "weekly", nextDueDate: "2030-01-07", installmentsRemaining: 6 },
      saleItems: [saleLine({ productId: bread.id, name: "Bread", quantity: 6, unitPricePesewas: 1200 })]
    });
    sold = await owner.transactions.get(transactionId);
  });
  await push(owner);
  await pull(second);
  for (const database of [owner, second]) assert.deepEqual(await figures(database), [4000, 7200, 6]);
});
afterEach(() => [owner, second].forEach((database) => database.close()));

test("a return and its undo reach the other phone: stock, debt and plan are right on both after each", async () => {
  const returned = await giveBack(owner);
  assert.deepEqual(await figures(owner), [6000, 4800, 4]);
  await push(owner);
  await pull(second);
  assert.deepEqual(await figures(second), [6000, 4800, 4]);
  await save(owner, returnUndoRecord({ returned }));
  await push(owner);
  await pull(second);
  for (const database of [owner, second]) {
    assert.deepEqual(await figures(database), [4000, 7200, 6]);
    assert.deepEqual((await checkLedgerConsistency(database)).issues, []);
  }
});

test("whatever comes first, the undo, the return or the sale, the end is the same", async () => {
  const returned = await giveBack(owner);
  const undo = await save(owner, returnUndoRecord({ returned }));
  const [wireReturn, wireUndo, wireSale] = [returned, undo, sold].map((record) => ({ ...toWire("transactions", record)[0], soldBy: null }));
  const page = (...events) => ({ events, things: [], cursor: 0 });
  await applyPullPage(second, page(wireUndo));
  assert.deepEqual(await figures(second), [4000, 7200, 6]);
  await applyPullPage(second, page(wireReturn));
  assert.deepEqual(await figures(second), [4000, 7200, 6]);
  await second.transactions.bulkDelete([sold.id, undo.id]);
  await applyPullPage(second, page(wireSale));
  assert.deepEqual(await figures(second), [6000, 4800, 4], "the return waited for its sale");
  await applyPullPage(second, page(wireUndo));
  assert.deepEqual(await figures(second), [4000, 7200, 6]);
});

test("two phones return the same pieces offline: both records are kept, six pieces come back, nothing is owed below zero", async () => {
  await giveBack(owner, { quantity: 4 });
  await giveBack(second, { quantity: 4 });
  await push(owner);
  await push(second);
  for (const database of [owner, second]) {
    await pull(database);
    assert.equal(await database.transactions.where("type").equals("return").count(), 2);
    assert.deepEqual(await figures(database), [10_000, 0, 0]);
    assert.deepEqual((await checkLedgerConsistency(database)).issues, []);
  }
});

test("a payment on one phone and a return on the other: the balance stops at zero and is worked out, not refused", async (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  await on(second, () => recordDebtCollection({ debtId: sold.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 6000 }] }));
  await giveBack(owner);
  await push(second);
  await pull(owner);
  assert.deepEqual((await figures(owner)).slice(0, 2), [6000, 0]);
  assert.equal((await owner.debts.get(sold.debtId)).status, "paid");
  assert.equal(warned.mock.callCount(), 0);
});

test("a refused return counts for nothing until the server takes it; the mark never leaves the phone", async () => {
  const returned = await giveBack(owner);
  assert.equal((await push(owner, refuse)).rejected, 1);
  assert.deepEqual(await figures(owner), [4000, 7200, 6]);
  const [entry] = await owner.syncRejected.toArray();
  assert.deepEqual([entry.recordId, entry.reason], [returned.id, "invalid"]);
  const kept = await owner.transactions.get(returned.id);
  assert.equal(kept.refused, true);
  assert.equal("refused" in toWire("transactions", kept)[0].payload, false);
  assert.deepEqual((await checkLedgerConsistency(owner)).issues, []);

  await requeueRejected(owner, entry);
  assert.deepEqual(await figures(owner), [4000, 7200, 6], "Try again: still refused until the answer");
  assert.equal((await push(owner)).accepted, 1);
  assert.deepEqual(await figures(owner), [6000, 4800, 4]);
  assert.equal("refused" in await owner.transactions.get(returned.id), false);
  await pull(second);
  assert.deepEqual(await figures(second), [6000, 4800, 4]);
});

test("a refused undo: the return counts again", async () => {
  const returned = await giveBack(owner);
  await push(owner);
  await save(owner, returnUndoRecord({ returned }));
  assert.deepEqual(await figures(owner), [4000, 7200, 6]);
  await push(owner, refuse);
  assert.deepEqual(await figures(owner), [6000, 4800, 4]);
});

test("the consistency check says it when a return does not add up or names nothing here", async () => {
  await owner.transactions.bulkAdd([
    { id: "r", type: "return", saleId: sold.id, lines_json: "[{\"lineIndex\":0,\"quantityMilli\":1000,\"refundPesewas\":1200}]", offDebtPesewas: 0, paidBackPesewas: 1000, signedAmountPesewas: 0, createdAt: 1 },
    { id: "u", type: "return_undo", returnId: "gone", saleId: sold.id, createdAt: 2 }
  ]);
  const { issues } = await checkLedgerConsistency(owner);
  assert.deepEqual(issues.filter(({ recordId }) => ["r", "u"].includes(recordId)).map(({ code, recordId }) => [code, recordId]), [["invalid_amount", "r"], ["missing_reference", "u"]]);
});
