import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCsv } from "../src/export/buildCsv.js";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { dailySummary } from "../src/export/dailySummary.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { productIdFor, sale, saleLine } from "./helpers/builders.js";
import { at as localTime, exportApp, NOW } from "./helpers/exportApp.js";
import { calculate, columnOf, headingsOf, readBook, shownIn } from "./helpers/exportSample.js";

// The files of a shop with No profit yet (the rule: noProfitYet.test.js): its Estimated profit is empty in the Daily
// summary and in By shop, the totals leave the shop out, and every other column is as it was.
const PERIOD = { from: "2026-12-08", to: "2026-12-10" };
const at = (day, hour = 9) => new Date(2026, 11, day, hour).getTime();
const sold = (day, product, amountPesewas) => sale({ amountPesewas, createdAt: at(day), items: [saleLine({ productId: productIdFor(product), quantity: 1, unitPricePesewas: amountPesewas }, { saved: true })] });
const spent = { id: "spent", type: "expense", category: "transport", amountPesewas: 250, paidWith: "cash", createdAt: at(9) };
const products = [{ id: productIdFor(1), cost_price_pesewas: 600 }, { id: productIdFor(2) }];

const good = { name: "Madina", currency: "GHS", products, transactions: [sold(8, 1, 1_000), sold(9, 1, 2_000)] };
const bare = { name: "Osu", currency: "GHS", products, transactions: [sold(8, 2, 4_000), spent], stockBefore: 0 };
const reportOf = (shops, profit = true) => dailySummary({ shops, period: PERIOD, profit });
// The same shops when nothing is known of the four weeks before: the file as it was.
const asBefore = (shops) => reportOf(shops.map((shop) => ({ ...shop, stockBefore: undefined })));

test("the rows: no profit on any day of such a shop, also one with no sales; the other figures and the other shop are unchanged", () => {
  const { rows } = reportOf([good, bare]);
  const before = asBefore([good, bare]).rows;
  assert.deepEqual(before.filter(({ shop }) => shop === "Osu").map(({ profit }) => profit), [4_000, -250, 0], "control: the old estimate");
  assert.deepEqual(rows, before.map((row) => (row.shop === "Osu" ? { ...row, profit: null } : row)));
  assert.deepEqual(rows.filter(({ shop }) => shop === "Madina").map(({ profit }) => profit), [400, 1_400, 0]);
});

test("stock bought in the period or before it, or one cost: the profit is there", () => {
  const stock = { ...spent, id: "stock", category: "stock", amountPesewas: 900 };
  for (const [what, shop] of Object.entries({
    "in the period": { ...bare, transactions: [...bare.transactions, stock] },
    "in the four weeks before": { ...bare, stockBefore: 900 },
    "a cost": { ...bare, transactions: [...bare.transactions, sold(9, 1, 1_000)] }
  })) assert.ok(reportOf([shop]).rows.every(({ profit }) => Number.isInteger(profit)), what);
});

test("without the right to see profit nothing about it is in the rows", () => {
  for (const row of reportOf([good, bare], false).rows) assert.ok(!("profit" in row) && !("countedOn" in row));
});

test("the CSV: the field is empty, no zero and no word", () => {
  const lines = buildCsv(reportOf([good, bare])).trim().split("\r\n").map((line) => line.split(","));
  const profit = lines[0].indexOf("Estimated profit");
  assert.deepEqual(lines.slice(1).map((line) => [line[1], line[profit]]), [["Madina", "4.00"], ["Osu", ""], ["Madina", "14.00"], ["Osu", ""], ["Madina", "0.00"], ["Osu", ""]]);
});

test("from the phone's own records to the file: empty, and an amount once stock was bought in the four weeks before", async () => {
  const app = await exportApp();
  try {
    const period = buildMyMoneyPeriod("custom", new Date(NOW), { from: "2026-12-17", to: "2026-12-17" });
    const id = (number) => `0190aaaa-0000-7000-8000-00000000000${number}`;
    const items = [{ productId: "0190bbbb-0000-7000-8000-000000000001", name: "Soap", quantityMilli: 1000, unit: "piece", unitPricePesewas: 100, total_amount: 100 }];
    await app.m.db.transactions.add({
      id: id(1), shopId: app.shopId, type: "sale", amountPesewas: 100, total_amount: 100, paymentType: "cash", cashReceivedPesewas: 100, momoReceivedPesewas: 0,
      items_json: JSON.stringify(items), createdAt: localTime("2026-12-17T09:00:00"), updatedAt: 1
    });
    const profitIn = async (number) => {
      await app.m.exporting.exportScreen({ screen: "whatSells", format: "csv", period });
      const [headings, row] = (await app.files[number].blob.text()).trim().split("\r\n").map((line) => line.split(","));
      return row[headings.indexOf("Estimated profit")];
    };
    assert.equal(await profitIn(0), "");
    await app.m.db.transactions.add({
      id: id(2), shopId: app.shopId, type: "expense", category: "stock", amountPesewas: 70, paidAmountPesewas: 70, payment_method: "cash", createdAt: localTime("2026-12-01T09:00:00"), updatedAt: 1
    });
    assert.equal(await profitIn(1), "1.00");
  } finally {
    await app.end();
  }
});

for (const look of Object.keys(EXPORT_LOOKS)) {
  test(`${look}: the cells are empty, and the totals leave the shop out`, async () => {
    const report = reportOf([good, bare]);
    const book = await readBook(await buildWorkbook(report, look));
    const sheet = book.getWorksheet("Daily summary");
    const profit = columnOf(sheet, 4, "Estimated profit");
    assert.deepEqual(report.rows.map((_, index) => sheet.getCell(5 + index, profit).value), [4, null, 14, null, 0, null]);
    const totalRow = 4 + report.rows.length + (look === "plain" ? 1 : 2);
    const total = (heading) => sheet.getCell(totalRow, columnOf(sheet, 4, heading));
    assert.deepEqual([shownIn(total("Estimated profit")), calculate(book, sheet, total("Estimated profit").formula)], [18, 18]);
    assert.equal(shownIn(total("Sales")), 70, "the sales keep both shops");

    const byShop = book.getWorksheet("By shop");
    const header = [3, 4].find((row) => byShop.getCell(row, 1).value === "Shop");
    const cells = (heading) => [1, 2, 3].map((row) => byShop.getCell(header + row, columnOf(byShop, header, heading)));
    assert.deepEqual(cells("Estimated profit").map(shownIn), [18, null, 18]);
    // 18.00 of Madina's 30.00: the 40.00 of Osu are not in it.
    assert.deepEqual(cells("Profit per 100 of sales").map(shownIn), [60, null, 60]);
    const [sales, estimated] = ["Sales", "Estimated profit"].map((heading) => String.fromCharCode(64 + columnOf(byShop, header, heading)));
    const [first, last] = [header + 1, header + 2];
    const withProfit = `SUMIFS(${sales}${first}:${sales}${last},${estimated}${first}:${estimated}${last},"<>")`;
    assert.equal(cells("Profit per 100 of sales")[2].formula, `IF(${withProfit}=0,0,${estimated}${header + 3}/${withProfit}*100)`);
  });

  test(`${look}: such a shop alone, or only such shops: the total is empty too; the other columns are drawn as before`, async () => {
    for (const shops of [[bare], [bare, { ...bare, name: "Accra" }]]) {
      const [now, before] = [await readBook(await buildWorkbook(reportOf(shops), look)), await readBook(await buildWorkbook(asBefore(shops), look))];
      for (const sheet of now.worksheets.filter(({ name }) => name !== "Read me")) {
        const header = [3, 4].find((row) => ["Date", "Shop"].includes(sheet.getCell(row, 1).value));
        const old = before.getWorksheet(sheet.name);
        const headings = headingsOf(sheet, header);
        assert.deepEqual(headings, headingsOf(old, header));
        for (let row = header + 1; row <= old.rowCount; row += 1) {
          headings.forEach((heading, index) => {
            const [cell, was] = [sheet.getCell(row, index + 1), old.getCell(row, index + 1)];
            const profit = ["Estimated profit", "Profit per 100 of sales"].includes(heading);
            assert.deepEqual(cell.value, profit ? null : was.value, `${sheet.name} ${cell.address}`);
          });
        }
      }
    }
  });
}
