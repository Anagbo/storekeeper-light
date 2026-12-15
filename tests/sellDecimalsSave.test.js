import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { getCreditReasonCase } from "../src/pos/creditDraft.js";
import { buildSaleReceiptMessage } from "../src/pos/saleReceipt.js";
import { buildSaleReceiptFromTransaction } from "../src/pos/receiptTemplates.js";

// A decimal sale after the cart: saving, stock, credit text, receipts and profit use the one rule.
beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

const stock = (countedQuantityMilli, unit) => ({ trackStock: true, unit, lowStockAtMilli: null, countedQuantityMilli });
const lineOf = (item, quantityMilli) => ({ productId: item.id, name: item.name, quantityMilli, unit: item.unit, unitPricePesewas: item.defaultPricePesewas });

async function cart() {
  const sugar = await createProduct({ name: "Sugar", pricePesewas: 1045, costPricePesewas: 701, stock: stock(10000, "kg") });
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, costPricePesewas: 300, stock: stock(20000, "piece") });
  return { sugar, bread, saleItems: [lineOf(sugar, 2500), lineOf(bread, 2000)] };
}

test("a piece and 2.5 kg: line totals, exact stock, receipts and profit", async () => {
  const { sugar, bread, saleItems } = await cart();
  const sale = await recordCashSale({ amountPesewas: 3613, saleItems });
  const lines = JSON.parse(sale.items_json);
  assert.deepEqual(lines.map((line) => [line.quantityMilli, line.unit, line.total_amount]), [[2500, "kg", 2613], [2000, "piece", 1000]]);
  assert.deepEqual((await db.products.bulkGet([sugar.id, bread.id])).map((item) => item.onHandMilli), [7500, 18000]);
  for (const text of [buildSaleReceiptMessage(sale, "Shop"), buildSaleReceiptFromTransaction(sale, "Shop")]) {
    assert.match(text, /Sugar × 2\.5 kg: GH₵26\.13/);
    assert.match(text, /Bread × 2: GH₵10\.00/);
    assert.match(text, /Total: GH₵36\.13/);
  }
  // Sugar 2613 - 1753 (701 x 2.5 = 1752.5) = 860; Bread 1000 - 600 = 400.
  assert.deepEqual(getItemProfit([sale]), { profitPesewas: 1260, countedSalesPesewas: 3613, countedLines: 2, totalLines: 2 });
});

test("one rounding of the whole sale is refused: the total is the sum of the rounded lines", async () => {
  const a = await createProduct({ name: "A", pricePesewas: 333, stock: stock(null, "kg") });
  const b = await createProduct({ name: "B", pricePesewas: 333, stock: stock(null, "kg") });
  const saleItems = [lineOf(a, 1500), lineOf(b, 1500)];
  await assert.rejects(recordCashSale({ amountPesewas: 999, saleItems }), TypeError);
  assert.equal((await recordCashSale({ amountPesewas: 1000, saleItems })).amountPesewas, 1000);
});

test("on credit: the text says 2.5 kg, the debt is the line total and the stock goes down exactly", async () => {
  const { sugar } = await cart();
  const saleItems = [lineOf(sugar, 2500)];
  assert.deepEqual(getCreditReasonCase({ saleItems }), { kind: "items", text: "Sugar × 2.5 kg" });
  const { saleTransaction } = await recordCreditSale({ name: "Ama", phone: "0244123456", amountPesewas: 2613, saleItems });
  assert.equal(saleTransaction.creditExtendedPesewas, 2613);
  assert.equal((await db.products.get(sugar.id)).onHandMilli, 7500);
});

test("the smallest amount, 0.001 kg, leaves exact stock", async () => {
  const gold = await createProduct({ name: "Gold", pricePesewas: 50_000, stock: stock(1000, "kg") });
  const sale = await recordCashSale({ amountPesewas: 50, saleItems: [lineOf(gold, 1)] });
  assert.equal((await db.products.get(gold.id)).onHandMilli, 999);
  assert.match(buildSaleReceiptMessage(sale, "Shop"), /Gold × 0\.001 kg: GH₵0\.50/);
});
