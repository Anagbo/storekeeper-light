import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct, removeProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { closeShop } from "../src/db/shops.js";
import { recordStockAdjust, recordStockArrived } from "../src/db/stock.js";
import { loadStockBatches, loadStockNow } from "../src/db/stockBatches.js";
import { STOCK_NOW_TABLE, stockNowReport } from "../src/export/stockNowTable.js";
import { columnsOf } from "../src/export/tableSheet.js";
import { daysLeftOf, runningOut } from "../src/utils/runOut.js";
import { shelfValue } from "../src/utils/shelfValue.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// The table Stock now (docs/handoff/export-standard.md): the figures of the Stock screen, one row per item. Records are
// made by the app's own saves.
const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "stockEvents"];
const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const NOW = new Date(2026, 10, 30, 18).getTime();
const milli = (units) => Math.round(units * 1000);

beforeEach(async () => {
  await useTestShop();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
});
after(async () => {
  await closeShop();
  db.close();
  await db.delete();
});

const item = (name, { unit = "piece", cost, counted = true, price = 500 } = {}) =>
  createProduct({ name, pricePesewas: price, ...(cost !== undefined && { costPricePesewas: cost }), ...(counted && { stock: { trackStock: true, unit, countedQuantityMilli: null } }) });
const deliver = (day, product, units, unitCostPesewas = null) => recordStockArrived({ lines: [{ productId: product.id, quantityMilli: milli(units), unitCostPesewas }], now: at(day) });
let attempts = 0;
async function sell(day, product, units) {
  const saleItems = [saleLine({ productId: product.id, name: product.name, unit: product.unit, quantityMilli: milli(units), unitPricePesewas: 500 }, { saved: true })];
  attempts += 1;
  return recordCashSale({ amountPesewas: saleItems[0].total_amount, saleItems, attemptId: `stock-now-${attempts}`, now: at(day) });
}

async function reportNow(profit = true) {
  const { products, items, lastSaleAt } = await loadStockNow({ withCost: profit, now: NOW });
  return stockNowReport({ shops: [{ name: "My shop", currency: "GHS", products, items, lastSaleAt }], now: NOW, profit });
}
const rowsByItem = ({ rows }) => Object.fromEntries(rows.map((row) => [row.item, row]));

test("one row per item, by category then item, worked out by hand", async () => {
  const rice = await item("Rice", { unit: "kg", cost: 320 });
  // The category comes with an item of the starter list.
  await db.products.update(rice.id, { category: "Food" });
  const soap = await item("Soap", { cost: 200 });
  const bread = await item("Bread", { counted: false });
  const gone = await item("Old lamp");
  await deliver(1, rice, 10, 300);
  await deliver(2, rice, 10, 400);
  for (const day of [20, 22, 24]) await sell(day, { ...rice, unit: "kg" }, 1.5);
  await deliver(1, soap, 1, 200);
  await sell(3, soap, 3);
  await sell(5, bread, 1);
  const undone = await sell(6, bread, 1);
  await undoCashSale(undone.id, { from: "strip", now: at(6) + 1_000 });
  await deliver(1, gone, 5, 100);
  await removeProduct(gone.id);

  const report = await reportNow();
  const rows = rowsByItem(report);
  assert.deepEqual(Object.keys(rows).sort(), ["Bread", "Rice", "Soap"], "the removed item is not in it");
  const start = { shop: "My shop", price: 500, currency: "GHS" };
  // 20 came, 4.5 went: 5.5 of the first delivery at 3.00 and 10 at 4.00. 15.5 x 29 days / 4.5 = 99.9. The last delivery
  // set the item's cost to 4.00.
  assert.deepEqual(rows.Rice, { ...start, item: "Rice", category: "Food", inStock: 15_500, unit: "Kg", costOfOne: 400, value: 5_650, daysLeft: 99, lastSold: "2026-11-24" });
  // Sold more than came in: as it is, with no value and no forecast.
  assert.deepEqual(rows.Soap, { ...start, item: "Soap", category: rows.Soap.category, inStock: -2_000, unit: "Piece", costOfOne: 200, value: null, daysLeft: null, lastSold: "2026-11-03" });
  // Not counted: no stock, no value, no forecast, but its last sale (the undone one is not a sale).
  assert.deepEqual(rows.Bread, { ...start, item: "Bread", category: rows.Bread.category, inStock: null, unit: "Piece", costOfOne: null, value: null, daysLeft: null, lastSold: "2026-11-05" });
  const order = report.rows.map(({ category, item: name }) => `${category} ${name}`);
  assert.deepEqual(order, [...order].sort((left, right) => left.localeCompare(right)));
  assert.equal(STOCK_NOW_TABLE.subtitle(report), "30 Nov 2026  ·  My shop  ·  3 items");
});

test("random shops: the values add up to Money on your shelf, the days are those of Running out soon", async () => {
  let forecasts = 0;
  for (let seed = 1; seed <= 6; seed += 1) {
    await Promise.all(TABLES.map((name) => db.table(name).clear()));
    const random = randomBelow(seed);
    const made = [];
    for (let number = 0; number < 6; number += 1) made.push(await item(`Item ${number}`, { counted: number !== 5 }));
    for (let step = 0; step < 25; step += 1) {
      const product = made[random(6)];
      const day = 1 + step;
      const kind = random(5);
      if (kind === 0 && product !== made[5]) await deliver(day, product, 1 + random(40), random(4) ? 100 + random(900) : null);
      else if (kind === 1 && product !== made[5]) await recordStockAdjust({ productId: product.id, signedQuantityMilli: -milli(1), reason: "damaged", now: at(day) });
      else await sell(day, product, 1 + random(4));
    }
    const items = await loadStockBatches({ withCost: true, now: NOW });
    const names = new Map(made.map(({ id, name }) => [id, name]));
    const { rows } = await reportNow();
    assert.equal(BigInt(rows.reduce((sum, { value }) => sum + (value ?? 0), 0)), shelfValue(items, names).totalPesewas, `shop ${seed}`);
    const byName = rowsByItem({ rows });
    for (const [id, figures] of items) assert.equal(byName[names.get(id)].inStock, figures.onHandMilli, `shop ${seed}: ${names.get(id)}`);
    const soon = runningOut(items, names).rows;
    for (const { name, daysLeft } of soon) assert.equal(byName[name].daysLeft, daysLeft, `shop ${seed}: ${name}`);
    forecasts += rows.filter(({ daysLeft }) => daysLeft !== null).length;
  }
  assert.ok(forecasts > 0, "some item had enough sales to tell");
});

test("days left: past the 14 days of the screen too; empty when the screen has no forecast", () => {
  const figures = { unitChanged: false, onHandMilli: 500_000, windowSoldMilli: 30_000, sellingDays: 3, historyDays: 60 };
  assert.equal(daysLeftOf(figures), 500);
  for (const less of [{ sellingDays: 2 }, { historyDays: 13 }, { unitChanged: true }, { onHandMilli: 0 }, { onHandMilli: -1 }, { windowSoldMilli: 0 }]) assert.equal(daysLeftOf({ ...figures, ...less }), null, JSON.stringify(less));
});

test("without the right to see costs: no cost and no value in the rows, the columns or the words", async () => {
  const rice = await item("Rice", { cost: 320 });
  await deliver(1, rice, 10, 300);
  const report = await reportNow(false);
  assert.deepEqual(Object.keys(report.rows[0]), ["shop", "item", "category", "inStock", "unit", "price", "daysLeft", "lastSold", "currency"]);
  assert.doesNotMatch(JSON.stringify([STOCK_NOW_TABLE.about, columnsOf(STOCK_NOW_TABLE, report)]), /cost|profit/i);
  assert.deepEqual(columnsOf(STOCK_NOW_TABLE, { profit: true }).map(({ heading }) => heading), ["Shop", "Item", "Category", "In stock", "Unit", "Price", "Cost for one", "Value at cost", "Days left", "Last sold", "Currency"]);
  assert.deepEqual(STOCK_NOW_TABLE.columns.filter(({ total }) => total).map(({ heading }) => heading), ["Value at cost"]);
});

test("a hidden item is in it; a name and a category a spreadsheet would take for a formula are text; no price is empty", () => {
  const products = ["=", "+", "-", "@"].map((sign, index) => ({ id: productIdFor(index + 1), name: `${sign}1+1`, category: `${sign}2`, unit: "piece", active: false }));
  const { rows } = stockNowReport({ shops: [{ name: "My shop", currency: "GHS", products, items: new Map(), lastSaleAt: new Map() }], now: NOW });
  assert.deepEqual(rows.map(({ item: name }) => name).sort(), ["'+1+1", "'-1+1", "'=1+1", "'@1+1"].sort());
  for (const { category, price, lastSold } of rows) assert.ok(category.startsWith("'") && price === null && lastSold === null);
});
