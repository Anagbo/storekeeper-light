import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { at, exportApp } from "./helpers/exportApp.js";
import { allTexts, columnOf, headingsOf, shownIn } from "./helpers/exportSample.js";

// The sheets Sales and Sale lines in the Excel file of What sells, on the real PosApp. The rest of the screen's buttons:
// tests/exportButtons.test.js; the figures: tests/exportSaleTables.test.js.
let app;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

const PHONES = { customer: "0241112223", seller: "0242223334", supplier: "0243334445" };
async function shop() {
  const { m, shopId } = app;
  await m.shops.saveShopName("Kejetia");
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 1_000, costPricePesewas: 600 });
  await m.sales.recordCashSale({ amountPesewas: 2_000, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 2_000, unit: "piece", unitPricePesewas: 1_000 }], attemptId: "a", now: at("2026-12-17T09:00:00") });
  await m.debts.recordCreditSale({ name: "Ama Mensah", phone: PHONES.customer, amountPesewas: 5_000, initialPaymentPesewas: 2_000, attemptId: "b", now: at("2026-12-18T09:00:00") });
  await m.db.suppliers.put({ id: "0190aaaa-0000-7000-8000-0000000000c1", name: "Yaw Wholesale", nameLower: "yaw wholesale", phone: PHONES.supplier, createdAt: 1, updatedAt: 1 });
  // A sale by a seller of a shared phone, whose name and phone number this phone keeps.
  await m.db.syncState.put({ key: "sellers", shared: true, sellers: [{ userId: "kofi", name: "Kofi Boateng", phone: PHONES.seller }] });
  await m.db.transactions.put({ id: "0190aaaa-0000-7000-8000-0000000000a1", shopId, type: "sale", soldBy: "kofi", amountPesewas: 750, total_amount: 750, paymentType: "momo", payment_method: "momo", cashReceivedPesewas: 0, momoReceivedPesewas: 750, items_json: "[]", createdAt: at("2026-12-18T11:00:00"), updatedAt: 1 });
}
const valuesOf = (sheet, heading, count) => Array.from({ length: count }, (_, index) => shownIn(sheet.getCell(5 + index, columnOf(sheet, 4, heading))));

test("Excel: Daily summary, Sales, Sale lines, Read me, of one read, with totals that tie", async () => {
  await shop();
  await app.open("WhatSells");
  const before = await app.everything();
  const book = await app.book();
  assert.deepEqual(await app.everything(), before, "nothing is written");
  assert.deepEqual(book.worksheets.map(({ name }) => name), ["Daily summary", "Sales", "Sale lines", "Read me"]);
  const [daily, sales, lines] = book.worksheets;
  assert.deepEqual(valuesOf(sales, "Customer", 3), ["–", "Ama Mensah", "–"]);
  assert.deepEqual(valuesOf(sales, "Sold by", 3), ["You", "You", "Kofi Boateng"]);
  assert.deepEqual(valuesOf(sales, "Sales", 4), [20, 50, 7.5, 77.5]);
  assert.deepEqual(valuesOf(lines, "Item", 3), ["Rice", "Sales with no item", "Sales with no item"]);
  assert.deepEqual(valuesOf(lines, "Profit", 4), [8, "–", "–", 8]);
  for (const heading of ["Sales", "Cash", "MoMo", "Given on credit"]) assert.equal(valuesOf(sales, heading, 4)[3], valuesOf(daily, heading, 3)[2], heading);
  assert.equal(valuesOf(lines, "Sales", 4)[3], 77.5);
});

test("no phone number of a customer, a seller or a supplier in any cell or in the CSV", async () => {
  await shop();
  for (const route of ["WhatSells", "CustomersAndSellers", "HowMyStockFared"]) {
    await app.open(route);
    const texts = [...allTexts(await app.book()), ...(await app.csv())].join("\n");
    for (const phone of Object.values(PHONES)) assert.ok(!texts.replace(/\s/g, "").includes(phone.slice(1)), `${route}: ${phone}`);
  }
});

test("a sale whose amounts do not match is left out, and Read me says so in the words of the screen", async () => {
  await shop();
  const { m, shopId } = app;
  await m.db.transactions.put({ id: "0190aaaa-0000-7000-8000-0000000000a2", shopId, type: "sale", amountPesewas: 900, total_amount: 900, paymentType: "cash", cashReceivedPesewas: 100, momoReceivedPesewas: 0, items_json: "[]", createdAt: at("2026-12-18T12:00:00"), updatedAt: 1 });
  await app.open("WhatSells");
  const book = await app.book();
  assert.ok(allTexts(book).includes("1 sale is not counted because its amounts do not match."));
  assert.equal(valuesOf(book.getWorksheet("Sales"), "Sales", 4)[3], 77.5);
});

test("without the right to see profit: the words cost and profit are nowhere in the file", async () => {
  await shop();
  await app.open("WhatSells", { without: ["view_profit"] });
  const book = await app.book();
  assert.doesNotMatch(allTexts(book).join("\n"), /cost|profit/i);
  assert.deepEqual(headingsOf(book.getWorksheet("Sale lines"), 4), ["Date", "Day", "Time", "Shop", "Item", "Category", "Quantity", "Unit", "Price", "Sales", "Sold by", "Currency", "Price level"]);
});
