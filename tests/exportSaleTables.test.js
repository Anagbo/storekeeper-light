import assert from "node:assert/strict";
import { test } from "node:test";
import { dailySummary } from "../src/export/dailySummary.js";
import { SALE_LINES_TABLE, saleReports, SALES_TABLE } from "../src/export/saleTables.js";
import { columnsOf } from "../src/export/tableSheet.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { summarizeMyMoneyChecked } from "../src/pos/myMoneyReport.js";
import { productIdFor, sale, saleLine, saleReversal } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// The tables Sales and Sale lines (docs/handoff/export-standard.md): the same money as the Daily summary, sale by sale
// and line by line.
const WEEK = buildMyMoneyPeriod("custom", new Date(2026, 11, 22, 12), { from: "2026-12-08", to: "2026-12-14" });
const at = (day, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
const SELLERS = { ownerId: "owner", names: new Map([["kofi", "Kofi Boateng"]]) };
const shop = (transactions, more = {}) => ({ name: "My shop", currency: "GHS", transactions, products: [], customers: new Map(), sellers: SELLERS, ...more });
const reportsOf = (transactions, more, profit = true) => saleReports({ shops: [shop(transactions, more)], period: WEEK, profit });

const RICE = { id: productIdFor(1), name: "Rice", category: "Food", unit: "kg", cost_price_pesewas: 700 };
const SOAP = { id: productIdFor(2), name: "Soap", category: "Home", unit: "piece" };
const GONE = { id: productIdFor(3), name: "New name", category: "Old things", unit: "piece", cost_price_pesewas: 100, deletedAt: at(20) };
const PRODUCTS = [RICE, SOAP, GONE];
const line = (item, fields) => saleLine({ productId: item.id, name: item.name, unit: item.unit, ...fields }, { saved: true });

test("one row per sale, oldest first: how it was paid, the customer, who sold it, how many lines", () => {
  const split = sale({ amountPesewas: 3_500, cashReceivedPesewas: 1_500, momoReceivedPesewas: 2_000, soldBy: "owner", createdAt: at(9, 14, 5), items: [line(RICE, { quantityMilli: 2_500, unitPricePesewas: 1_000 }), line(SOAP, { quantity: 2, unitPricePesewas: 500 })] });
  const credit = sale({ type: "installment_sale", paymentType: "credit", amountPesewas: 5_000, cashReceivedPesewas: 1_000, creditExtendedPesewas: 4_000, customerId: "ama", customer_name: "Ama old", soldBy: "kofi", createdAt: at(8) });
  const undone = sale({ amountPesewas: 9_900, createdAt: at(10) });
  const { sales } = reportsOf([split, undone, saleReversal(undone, { createdAt: at(21) }), credit], { customers: new Map([["ama", "ama mensah"]]) });
  const start = { shop: "My shop", currency: "GHS" };
  assert.deepEqual(sales.rows, [
    { ...start, date: "2026-12-08", day: "Tue", time: "09:00", customer: sales.rows[0].customer, soldBy: "Kofi Boateng", items: 0, sales: 5_000, cash: 1_000, momo: 0, credit: 4_000, priceLevel: "Retail" },
    { ...start, date: "2026-12-09", day: "Wed", time: "14:05", customer: null, soldBy: "You", items: 2, sales: 3_500, cash: 1_500, momo: 2_000, credit: 0, priceLevel: "Retail" }
  ]);
  assert.match(sales.rows[0].customer, /^ama mensah$/i, "the name of now, not the copy on the sale");
});

test("who sold it: You, a name, Another person, Name not recorded; a customer who is gone keeps the saved name", () => {
  const by = (soldBy, minute, more) => sale({ soldBy, createdAt: at(8, 9, minute), ...more });
  const { sales } = reportsOf([by("owner", 1), by("kofi", 2), by("stranger", 3), by(undefined, 4, { customerId: "gone", customer_name: "Yaa" })]);
  assert.deepEqual(sales.rows.map(({ soldBy }) => soldBy), ["You", "Kofi Boateng", "Another person", "Name not recorded"]);
  assert.deepEqual(sales.rows.map(({ customer }) => customer), [null, null, null, "Yaa"]);
});

test("one row per line: name, category, quantity, price, cost and profit of each kind of line", () => {
  const items = [
    line(RICE, { quantityMilli: 2_500, unitPricePesewas: 1_000 }),
    line(SOAP, { quantity: 2, unitPricePesewas: 500 }),
    line(GONE, { name: "Old lamp", quantity: 1, unitPricePesewas: 800, cost: 650 }),
    saleLine({ productId: null, name: "Other amount", unitPricePesewas: 300 }, { saved: true })
  ];
  const { lines } = reportsOf([sale({ amountPesewas: 4_600, items, soldBy: "owner", createdAt: at(8) }), sale({ amountPesewas: 700, soldBy: "owner", createdAt: at(8, 10) })], { products: PRODUCTS });
  const start = { date: "2026-12-08", day: "Tue", time: "09:00", shop: "My shop", soldBy: "You", currency: "GHS", priceLevel: "Retail" };
  const noItem = { item: "Sales with no item", category: null, quantity: null, unit: null, price: null, costOfOne: null, lineProfit: null };
  assert.deepEqual(lines.rows, [
    { ...start, item: "Rice", category: "Food", quantity: 2_500, unit: "Kg", price: 1_000, sales: 2_500, costOfOne: 700, lineProfit: 750 },
    { ...start, item: "Soap", category: "Home", quantity: 2_000, unit: "Piece", price: 500, sales: 1_000, costOfOne: null, lineProfit: null },
    { ...start, item: "Old lamp", category: "Old things", quantity: 1_000, unit: "Piece", price: 800, sales: 800, costOfOne: 650, lineProfit: 150 },
    { ...start, ...noItem, sales: 300 },
    { ...start, ...noItem, time: "10:00", sales: 700 }
  ]);
});

test("without the right to see profit: no cost and no profit in the rows, the columns or the words", () => {
  const { sales, lines } = reportsOf([sale({ items: [line(RICE, { unitPricePesewas: 1_000 })], createdAt: at(8) })], { products: PRODUCTS }, false);
  assert.deepEqual(Object.keys(lines.rows[0]).filter((key) => /cost|profit/i.test(key)), []);
  for (const report of [sales, lines]) assert.doesNotMatch(JSON.stringify([report.table.about, columnsOf(report.table, report)]), /cost|profit/i);
  assert.deepEqual(columnsOf(SALES_TABLE, sales).map(({ heading }) => heading), ["Date", "Day", "Time", "Shop", "Customer", "Sold by", "Items", "Sales", "Cash", "MoMo", "Given on credit", "Currency", "Price level"]);
  assert.deepEqual(columnsOf(SALE_LINES_TABLE, { profit: true }).map(({ heading }) => heading), ["Date", "Day", "Time", "Shop", "Item", "Category", "Quantity", "Unit", "Price", "Sales", "Cost for one", "Profit", "Sold by", "Currency", "Price level"]);
});

test("the last column of Sales is the price level: its name, (archived) after an archived one, Retail for a sale with none", () => {
  const made = (minute, priceLevelId) => sale({ createdAt: at(8, 9, minute), ...(priceLevelId && { priceLevelId }) });
  const sales = [made(1), made(2, "base"), made(3, "w"), made(4, "old"), made(5, "not-here")];
  const levels = [{ id: "base", name: null, isBase: true, archivedAt: null }, { id: "w", name: "wholesale", isBase: false, archivedAt: null }, { id: "old", name: "Friends", isBase: false, archivedAt: 5 }];
  const report = reportsOf(sales, { levels }).sales;
  assert.equal(columnsOf(SALES_TABLE, report).at(-1).heading, "Price level");
  assert.deepEqual(report.rows.map((row) => row.priceLevel), ["Retail", "Retail", "Wholesale", "Friends (archived)", null]);
  // The owner's own name for the base level.
  assert.equal(reportsOf([made(1)], { levels: [{ id: "base", name: "Shop price", isBase: true, archivedAt: null }] }).sales.rows[0].priceLevel, "Shop price");
});

test("the money columns have a total; quantities, prices and the number of lines have none", () => {
  const totals = (table) => table.columns.filter(({ total: added }) => added).map(({ heading }) => heading);
  assert.deepEqual(totals(SALES_TABLE), ["Sales", "Cash", "MoMo", "Given on credit"]);
  assert.deepEqual(totals(SALE_LINES_TABLE), ["Sales", "Profit"]);
});

test("random shops: the sales add up to the Daily summary, the lines to the sales, their profit to My money", () => {
  const seen = { undone: 0, noItem: 0, noCost: 0, mixed: 0 };
  for (let seed = 1; seed <= 100; seed += 1) {
    const random = randomBelow(seed);
    const records = [];
    for (let number = 0; number < 40; number += 1) {
      const items = Array.from({ length: random(4) }, () => {
        const kind = random(5);
        if (kind === 0) return saleLine({ productId: null, name: "Other amount", unitPricePesewas: 1 + random(900) }, { saved: true });
        if (kind === 1) return saleLine({ name: "Goods", totalPesewas: 1 + random(900) });
        return line(PRODUCTS[random(3)], { quantityMilli: 1 + random(5_000), unitPricePesewas: 1 + random(2_000), ...(random(3) === 0 && { cost: random(1_500) }) });
      });
      const amountPesewas = items.reduce((sum, { total_amount: amount }) => sum + amount, 0) || 1 + random(4_000);
      const cash = random(amountPesewas + 1);
      const momo = random(amountPesewas - cash + 1);
      const owed = amountPesewas - cash - momo;
      const record = sale({
        amountPesewas, items, cashReceivedPesewas: cash, momoReceivedPesewas: momo, createdAt: at(8 + random(7), random(24), random(60)),
        ...(owed > 0 && { type: "installment_sale", paymentType: "credit", creditExtendedPesewas: owed })
      });
      records.push(record);
      if (random(7) === 0) {
        records.push(saleReversal(record, { createdAt: at(8 + random(14)) }));
        seen.undone += 1;
      }
    }
    const { sales, lines } = reportsOf(records, { products: PRODUCTS });
    const daily = dailySummary({ shops: [shop(records, { products: PRODUCTS })], period: WEEK, profit: true });
    for (const key of ["sales", "cash", "momo", "credit"]) assert.equal(total(sales.rows, key), total(daily.rows, key), `shop ${seed}: ${key}`);
    assert.equal(sales.rows.length, total(daily.rows, "salesCount"), `shop ${seed}: how many`);
    assert.equal(total(lines.rows, "sales"), total(sales.rows, "sales"), `shop ${seed}: the lines`);
    assert.equal(total(lines.rows, "lineProfit"), getItemProfit(summarizeMyMoneyChecked(records).countable, PRODUCTS).profitPesewas, `shop ${seed}: the profit`);
    for (const row of sales.rows) assert.equal(row.sales, row.cash + row.momo + row.credit);
    const moments = sales.rows.map(({ date, time }) => `${date} ${time}`);
    assert.deepEqual(moments, [...moments].sort(), `shop ${seed}: oldest first`);
    seen.noItem += lines.rows.filter(({ item }) => item === "Sales with no item").length;
    seen.noCost += lines.rows.filter(({ quantity, costOfOne, lineProfit }) => quantity !== null && costOfOne === null && lineProfit === null).length;
    seen.mixed += sales.rows.filter(({ cash, momo, credit }) => cash && momo && credit).length;
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 100, `${what}: only ${count}`);
});

test("a sale whose amounts do not match is left out and counted; a sale of another day is not in the period", () => {
  const bad = sale({ amountPesewas: 900, cashReceivedPesewas: 100, createdAt: at(8) });
  const { sales, lines } = reportsOf([bad, sale({ createdAt: at(7) }), sale({ amountPesewas: 250, createdAt: at(8) })]);
  assert.deepEqual([sales.rows.map((row) => row.sales), sales.uncounted, lines.rows.length], [[250], { sales: 1, other: 0 }, 1]);
});

test("a line that comes to more than its sale: the rest is a row below zero, so the lines still add up to the sale", () => {
  const { lines } = reportsOf([sale({ amountPesewas: 1_200, items: [line(RICE, { quantity: 2, unitPricePesewas: 1_000 })], createdAt: at(8) })], { products: PRODUCTS });
  assert.deepEqual(lines.rows.map(({ item, sales }) => [item, sales]), [["Rice", 2_000], ["Sales with no item", -800]]);
});

test("names that a spreadsheet would take for a formula are text", () => {
  for (const sign of ["=", "+", "-", "@"]) {
    const name = `${sign}1+1`;
    const record = sale({ amountPesewas: 500, customerId: "c", items: [saleLine({ productId: productIdFor(9), name }, { saved: true })], soldBy: "s", createdAt: at(8) });
    const { sales, lines } = reportsOf([record], { customers: new Map([["c", name]]), sellers: { ownerId: "owner", names: new Map([["s", name]]) } });
    assert.deepEqual([sales.rows[0].customer, sales.rows[0].soldBy, lines.rows[0].item], [`'${name}`, `'${name}`, `'${name}`]);
  }
});
