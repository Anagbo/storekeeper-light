import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { OwnerOnlyError } from "../src/db/ownerOnly.js";
import { keepReceiptIdentity, RECEIPT_COUNTER_KEY } from "../src/db/receiptNumber.js";
import { CASH_SALE_UNDO_WINDOW_MS, recordCashSale, undoCashSale, UNDO_SALE_ERROR, UndoSaleError } from "../src/db/sales.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { readShopMoney } from "../src/db/shopMoneyReader.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { recomputeOnHand, recordStockAdjust, recordStockCount, recordStockIn } from "../src/db/stock.js";
import { orderByBestSellers, soldInWindow } from "../src/pos/bestSellers.js";
import { shopMoneyFigures } from "../src/pos/combinedMoney.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { createPosTransactionRows, describeHomeTableRow } from "../src/pos/transactionFeed.js";
import { CAPABILITIES } from "../src/sync/capabilities.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import { chooseSeller, resetSellingAs } from "../src/sync/sellingAs.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { getFinancialDateRange, getFinancialTransactions, summarizePosMoneySafely } from "../src/utils/financials.js";
import { product, saleLine } from "./helpers/builders.js";

// V2-6 run 2 (rules_global.undo_cash_sale points 1 to 4, 9 and 11): undoCashSale, the one save that undoes
// a cash sale. One income_reversal dated now, the stock given back by the recount alone, every guard inside
// the save, and every money reader without the sale.

// A Wednesday at noon: the same day, week and month hold every time used here.
const NOON = new Date(2026, 10, 18, 12).getTime();
const SECOND = 1_000;
const HOUR = 3_600_000;
const KOFI = { userId: "c3", name: "Kofi", pinSet: false };

let shopId;

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  shopId = currentShopId();
  resetSellerListMemory();
  resetSellingAs();
});
afterEach(() => resetSellingAs());
after(() => closeShop());

async function stockedItem(name, quantityMilli, fields = {}) {
  const item = product({ name, trackStock: true, defaultPricePesewas: 500, cost_price_pesewas: 300, ...fields });
  await db.products.add(item);
  await recordStockIn({ productId: item.id, quantityMilli, now: NOON - 3 * HOUR });
  return item;
}

// Sells [item, quantityMilli] pairs in cash, each its own line.
function sell(now, ...pairs) {
  const saleItems = pairs.map(([item, quantityMilli]) => saleLine({ productId: item.id, name: item.name, quantityMilli, unit: item.unit, unitPricePesewas: item.defaultPricePesewas }));
  const amountPesewas = pairs.reduce((sum, [item, quantityMilli]) => sum + item.defaultPricePesewas * quantityMilli / 1000, 0);
  return recordCashSale({ amountPesewas, saleItems, now });
}

const onHand = async (item) => (await db.products.get(item.id)).onHandMilli;
const reversals = () => db.transactions.where("type").equals("income_reversal").toArray();

// Refused with this code, and nothing at all written: no record, no outbox row, no stock change.
async function refused(code, undo) {
  const written = async () => JSON.stringify(await Promise.all([db.transactions, db.products, db.stockEvents, db.outbox].map((table) => table.toArray())));
  const before = await written();
  await assert.rejects(undo, (error) => {
    assert.equal(error.code, code);
    assert.ok(error instanceof (code === UNDO_SALE_ERROR.notAllowed ? OwnerOnlyError : UndoSaleError));
    return true;
  });
  assert.equal(await written(), before, `${code}: nothing is written`);
}

test("the save: one reversal with exactly the contract's fields, the stock back, the sale and the stock events untouched", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const sugar = await stockedItem("Sugar", 7_500, { unit: "kg", defaultPricePesewas: 400 });
  const sale = await sell(NOON, [bread, 2_000], [sugar, 1_250], [bread, 1_000]);
  const stockEvents = await db.stockEvents.toArray();
  assert.deepEqual([await onHand(bread), await onHand(sugar)], [7_000, 6_250]);

  const result = await undoCashSale(sale.id, { from: "strip", now: NOON + 4 * SECOND });

  assert.deepEqual([await onHand(bread), await onHand(sugar)], [10_000, 7_500]);
  assert.deepEqual(await db.stockEvents.toArray(), stockEvents, "no stock event: the reversal alone gives the stock back");
  assert.deepEqual(await db.transactions.get(sale.id), sale, "the sale record is not changed");
  const [reversal, ...others] = await reversals();
  assert.equal(others.length, 0);
  assert.deepEqual(result, { saleId: sale.id, reversalId: reversal.id, amountPesewas: sale.amountPesewas });
  const { id: _id, shopId: _shop, deviceId: _device, actorId, v: _v, ...fields } = reversal;
  assert.equal(actorId, sale.actorId, "who undid it: actorId only");
  assert.deepEqual(fields, {
    type: "income_reversal", reversalOfTransactionId: sale.id, reversalOf: sale.id,
    amountPesewas: sale.amountPesewas, total_amount: sale.amountPesewas, payment_method: "cash",
    items_json: "[]", note: "", createdAt: NOON + 4 * SECOND, updatedAt: NOON + 4 * SECOND
  }, "and no customerId, debtId, signedAmountPesewas, soldBy or receipt_no");
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
});

test("offline: the undo works and waits in the outbox after its sale", async () => {
  const sale = await sell(NOON, [await stockedItem("Bread", 10_000), 1_000]);
  const { reversalId } = await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
  const queued = (await db.outbox.orderBy("pushPriority").toArray()).filter((row) => row.table === "transactions").map((row) => row.recordId);
  assert.deepEqual(queued, [sale.id, reversalId]);
});

test("a keypad sale without items is undone too; stock at zero or below never refuses", async () => {
  const typed = await recordCashSale({ amountPesewas: 700, now: NOON });
  await undoCashSale(typed.id, { from: "strip", now: NOON + SECOND });
  const bread = await stockedItem("Bread", 1_000);
  const below = await sell(NOON, [bread, 4_000]);
  assert.equal(await onHand(bread), -3_000);
  await undoCashSale(below.id, { from: "details", now: NOON + HOUR });
  assert.equal(await onHand(bread), 1_000);
  assert.equal((await reversals()).length, 2);
});

test("refused: a sale that is not on this phone, and no sale at all", async () => {
  await refused("notFound", () => undoCashSale("no-such-sale", { from: "strip", now: NOON }));
  await refused("notFound", () => undoCashSale(undefined, { from: "details", now: NOON }));
  await assert.rejects(() => undoCashSale("no-such-sale", { now: NOON }), TypeError, "the caller must say where it was asked");
});

test("refused: MoMo, split and credit sales, and records that are not a sale", async () => {
  const momo = await recordCashSale({ amountPesewas: 600, cashReceivedPesewas: 0, momoReceivedPesewas: 600, now: NOON });
  const split = await recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 400, momoReceivedPesewas: 600, now: NOON });
  const credit = (await recordCreditSale({ amountPesewas: 1000, name: "Ama", now: NOON })).saleTransaction;
  const part = (await recordCreditSale({ amountPesewas: 1000, name: "Yaw", initialPaymentPesewas: 400, now: NOON })).saleTransaction;
  const cash = await recordCashSale({ amountPesewas: 500, now: NOON });
  const { reversalId } = await undoCashSale(cash.id, { from: "strip", now: NOON });
  for (const id of [momo.id, split.id, credit.id, part.id, reversalId]) {
    for (const from of ["strip", "details"]) await refused("notCash", () => undoCashSale(id, { from, now: NOON + SECOND }));
  }
});

test("refused: a sale already undone; two calls at the same moment write one reversal", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const sale = await sell(NOON, [bread, 3_000]);
  const calls = await Promise.allSettled([1, 2].map(() => undoCashSale(sale.id, { from: "strip", now: NOON + SECOND })));
  assert.deepEqual(calls.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(calls.find(({ status }) => status === "rejected").reason.code, "alreadyUndone");
  for (const from of ["strip", "details"]) await refused("alreadyUndone", () => undoCashSale(sale.id, { from, now: NOON + 2 * SECOND }));
  assert.equal((await reversals()).length, 1);
  assert.equal(await onHand(bread), 10_000);
});

test("from the strip: ten seconds from the save, and never when the clock went back", async () => {
  assert.equal(CASH_SALE_UNDO_WINDOW_MS, 10_000);
  const late = await recordCashSale({ amountPesewas: 500, now: NOON });
  await refused("expired", () => undoCashSale(late.id, { from: "strip", now: NOON + 10_001 }));
  await refused("expired", () => undoCashSale(late.id, { from: "strip", now: NOON - 1 }));
  await undoCashSale(late.id, { from: "strip", now: NOON + 10_000 });
});

test("from Details: the sale's own local day only", async () => {
  const lastMinute = new Date(2026, 10, 18, 23, 59, 55).getTime();
  const midnight = new Date(2026, 10, 19).getTime();
  const sale = await recordCashSale({ amountPesewas: 500, now: lastMinute });
  await refused("otherDay", () => undoCashSale(sale.id, { from: "details", now: midnight }));
  await refused("otherDay", () => undoCashSale(sale.id, { from: "details", now: new Date(2026, 10, 17, 23, 59).getTime() }));
  await undoCashSale(sale.id, { from: "details", now: midnight - 1 });
  const other = await recordCashSale({ amountPesewas: 500, now: lastMinute });
  await undoCashSale(other.id, { from: "strip", now: midnight + SECOND });
  assert.equal((await reversals()).length, 2, "the strip's ten seconds may cross midnight");
});

test("from Details: refused once an item of the sale was counted or adjusted after it", async () => {
  const change = {
    count: (productId, now) => recordStockCount({ productId, countedQuantityMilli: 5_000, now }),
    adjust: (productId, now) => recordStockAdjust({ productId, signedQuantityMilli: -1_000, reason: "damaged", now })
  };
  for (const [kind, save] of Object.entries(change)) {
    const bread = await stockedItem(`Bread ${kind}`, 10_000);
    const sugar = await stockedItem(`Sugar ${kind}`, 10_000);
    const milo = await stockedItem(`Milo ${kind}`, 10_000);
    const sale = await sell(NOON, [bread, 2_000], [sugar, 1_000]);
    // Before the sale, at its moment, on another item, or new stock: not a count of these goods since.
    await save(sugar.id, NOON - HOUR);
    await save(sugar.id, NOON);
    await save(milo.id, NOON + HOUR);
    await recordStockIn({ productId: sugar.id, quantityMilli: 3_000, now: NOON + HOUR });
    const free = await sell(NOON, [bread, 1_000], [sugar, 1_000]);
    await undoCashSale(free.id, { from: "details", now: NOON + 2 * HOUR });

    await save(sugar.id, NOON + 1);
    await refused("countedSince", () => undoCashSale(sale.id, { from: "details", now: NOON + 2 * HOUR }));
    await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
  }
});

test("refused: a salesperson; the owner may", async () => {
  const sale = await recordCashSale({ amountPesewas: 500, now: NOON });
  await rememberShopAccounts([shopId], { userId: "c3", role: "salesperson" }, { replace: true });
  for (const from of ["strip", "details"]) await refused("notAllowed", () => undoCashSale(sale.id, { from, now: NOON + SECOND }));
  await rememberShopAccounts([shopId], { userId: "o1", role: "owner" }, { replace: true });
  await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
});

// The salesperson's account has every right here, so only the person chosen on 87 decides (an owner session
// never uses the list: ownerKeptSellerList.test.js).
test("a shared phone with a salesperson signed in: refused while another salesperson is chosen on 87", async () => {
  await rememberShopAccounts([shopId], { userId: "o1", role: "salesperson", capabilities: CAPABILITIES, limits: {}, planId: "test" }, { replace: true });
  const esi = { userId: "o1", name: "Esi", pinSet: false };
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [KOFI, esi] });
  chooseSeller(KOFI, shopId);
  const sale = await recordCashSale({ amountPesewas: 500, now: NOON });
  assert.equal(sale.soldBy, "c3");
  for (const from of ["strip", "details"]) await refused("notAllowed", () => undoCashSale(sale.id, { from, now: NOON + SECOND }));

  chooseSeller(esi, shopId);
  const { reversalId } = await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
  const reversal = await db.transactions.get(reversalId);
  assert.equal(reversal.actorId, "o1");
  assert.equal("soldBy" in reversal, false);
  resetSellingAs();
  const second = await recordCashSale({ amountPesewas: 500, now: NOON });
  await undoCashSale(second.id, { from: "strip", now: NOON + SECOND });
});

test("the receipt counter is never lowered: the undone sale keeps its number and the next sale takes the next one", async () => {
  await keepReceiptIdentity([{ id: shopId, phoneLetter: "A", shopCode: "K7M2" }]);
  const first = await recordCashSale({ amountPesewas: 500, now: NOON });
  const undone = await recordCashSale({ amountPesewas: 600, now: NOON });
  assert.deepEqual([first.receipt_no, undone.receipt_no], ["K7M2-A-0001", "K7M2-A-0002"]);
  const counter = await db.meta.get(RECEIPT_COUNTER_KEY);
  const { reversalId } = await undoCashSale(undone.id, { from: "strip", now: NOON + SECOND });
  assert.deepEqual(await db.meta.get(RECEIPT_COUNTER_KEY), counter);
  assert.equal((await db.transactions.get(undone.id)).receipt_no, "K7M2-A-0002");
  assert.equal("receipt_no" in await db.transactions.get(reversalId), false);
  assert.equal((await recordCashSale({ amountPesewas: 700, now: NOON + 2 * SECOND })).receipt_no, "K7M2-A-0003");
});

// The columns of Total today, added from the rows as the wide table adds them (sumWideRows).
const wideTotals = (rows) => rows.map(describeHomeTableRow).reduce((sum, row) => [
  sum[0] + row.moneyInPesewas, sum[1] + row.spentPesewas, sum[2] + row.owedPesewas
], [0, 0, 0]);

// Every money reader, each through the function its screen calls.
async function readMoney(now) {
  const today = getFinancialDateRange("day", "", "", new Date(now));
  const transactions = await getFinancialTransactions(today);
  const { totals, skipped } = summarizePosMoneySafely(transactions);
  const report = await loadMyMoneyReport({ period: "week", now: new Date(now) });
  const week = { start: report.period.start, end: report.period.end };
  const shop = await readShopMoney(currentShopId(), week, { database: currentShopDatabase() });
  const everything = await db.transactions.toArray();
  return {
    "Money in today": { totals, skipped },
    "My money: Money and Sales": report.summary,
    "Sold each day": report.dailySales,
    "Sales by seller": report.salesBySeller,
    "Estimated profit": report.estimatedProfit,
    "Item profit": report.itemProfit,
    "Best sellers": orderByBestSellers(await db.products.toArray(), soldInWindow(everything, now)).map((item) => item.name),
    "All shops": shopMoneyFigures(shop.transactions, shop.products),
    // 24 keeps an undone sale as a muted row (undone: true); every other row and the totals made from the rows do not.
    "Today's transactions": createPosTransactionRows(transactions).filter((row) => !row.undone),
    "Total today (wide 24)": wideTotals(createPosTransactionRows(transactions))
  };
}

test("every money reader is as if the undone sale was never made", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const sugar = await stockedItem("Sugar", 10_000, { cost_price_pesewas: 450 });
  await sell(NOON - HOUR, [bread, 2_000]);
  const now = NOON + HOUR;
  const before = await readMoney(now);
  assert.deepEqual(before["Best sellers"], ["Bread", "Sugar"]);

  const sale = await sell(NOON, [sugar, 5_000]);
  const withSale = await readMoney(now);
  for (const reader of Object.keys(before)) assert.notDeepEqual(withSale[reader], before[reader], `${reader} counts the sale`);

  await undoCashSale(sale.id, { from: "details", now });
  const undone = await readMoney(now + SECOND);
  for (const reader of Object.keys(before)) assert.deepEqual(undone[reader], before[reader], `${reader} leaves the undone sale out`);
});

test("restore from a backup: the sale stays undone, the stock is right and it cannot be undone again", async () => {
  const bread = await stockedItem("Bread", 10_000);
  await sell(NOON, [bread, 1_000]);
  const sale = await sell(NOON, [bread, 3_000]);
  await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
  const before = await readMoney(NOON + HOUR);
  const backup = await buildBackup();
  backup.data.products = backup.data.products.map((item) => ({ ...item, onHandMilli: 1 }));
  await Promise.all([db.transactions, db.products, db.stockEvents].map((table) => table.clear()));

  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });

  assert.equal(await onHand(bread), 9_000);
  assert.deepEqual(await readMoney(NOON + HOUR), before);
  await refused("alreadyUndone", () => undoCashSale(sale.id, { from: "details", now: NOON + HOUR }));
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
});

// How often one recount reads each sale: once, whatever was undone (the reversals are read first,
// src/db/stock.js soldMilliFor).
async function saleReadsPerRecount() {
  const { transactions } = currentShopDatabase();
  const sales = await transactions.where("type").equals("sale").count();
  let reads = 0;
  const count = (record) => {
    if (record?.type === "sale") reads += 1;
    return record;
  };
  transactions.hook("reading", count);
  try {
    await recomputeOnHand();
  } finally {
    transactions.hook("reading").unsubscribe(count);
  }
  return { sales, reads };
}

test("one recount reads the sales once, after an undone collection and after an undone sale", async () => {
  const bread = await stockedItem("Bread", 10_000);
  for (let index = 0; index < 4; index += 1) await sell(NOON, [bread, 1_000]);
  const owed = await recordCreditSale({ amountPesewas: 1000, name: "Ama", now: NOON });
  const { collectionId } = await recordDebtCollection({ debtId: owed.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }], now: NOON });
  assert.deepEqual(await saleReadsPerRecount(), { sales: 5, reads: 5 });
  await undoDebtCollection({ collectionId, now: NOON + SECOND });
  assert.deepEqual(await saleReadsPerRecount(), { sales: 5, reads: 5 });

  const sale = await sell(NOON, [bread, 1_000]);
  await undoCashSale(sale.id, { from: "strip", now: NOON + SECOND });
  assert.deepEqual(await saleReadsPerRecount(), { sales: 6, reads: 6 });
});
