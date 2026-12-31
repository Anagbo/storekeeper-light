import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db/db.js";
import { buildCsv } from "../src/export/buildCsv.js";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { dailySummary } from "../src/export/dailySummary.js";
import { getFinancialTransactions } from "../src/lib/money.js";
import { returnRecord } from "../src/pos/returns/returnRecord.js";
import { productIdFor, sale, saleLine } from "./helpers/builders.js";
import { allTexts, calculate, columnOf, headingsOf, readBook, sampleReport, shownIn } from "./helpers/exportSample.js";

// The numbers and the words of the two files (docs/handoff/export-standard.md); how each look is drawn is in
// tests/exportWorkbook.test.js.
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual}, not ${expected}`);
const WITH_PROFIT = ["Date", "Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Returned", "Money spent", "Estimated profit", "Profit counted on", "Number of sales", "Currency"];
const PROFIT = ["Estimated profit", "Profit counted on"];
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

test("CSV: a BOM, one line of headings, ISO dates, plain numbers with a dot, Currency last", () => {
  const report = {
    profit: true,
    rows: [
      { date: "2026-12-08", day: "Tue", shop: "My shop", sales: 151_349, cash: 82_210, momo: 51_552, credit: 17_587, debtsPaid: 0, returned: 1_205, spent: 5, profit: -1_250, countedOn: 0.896, salesCount: 83, currency: "GHS" },
      { date: "2026-12-08", day: "Tue", shop: "Ama, \"Sons\"", sales: 0, cash: 0, momo: 0, credit: 0, debtsPaid: 100, returned: 0, spent: 0, profit: 0, countedOn: null, salesCount: 0, currency: "NGN" }
    ]
  };
  assert.equal(buildCsv(report), [
    `\uFEFF${WITH_PROFIT.join(",")}`,
    "2026-12-08,My shop,1513.49,822.10,515.52,175.87,0.00,12.05,0.05,-12.50,90,83,GHS",
    "2026-12-08,\"Ama, \"\"Sons\"\"\",0.00,0.00,0.00,0.00,1.00,0.00,0.00,0.00,,0,NGN",
    ""
  ].join("\r\n"));
});

test("CSV: the sample, with and without profit; a name that starts with = has a quote before it", () => {
  const lines = (report) => buildCsv(report).slice(1).trimEnd().split("\r\n").map((line) => line.split(","));
  const [headings, ...rows] = lines(sampleReport());
  assert.deepEqual(headings, WITH_PROFIT);
  assert.equal(rows.length, 3 * 14);
  assert.ok(rows.every((row) => row.length === 13 && /^2026-12-\d\d$/.test(row[0]) && row[12] === "GHS"));
  assert.deepEqual(lines(sampleReport({ profit: false }))[0], WITH_PROFIT.filter((heading) => !PROFIT.includes(heading)));
  assert.equal(lines(sampleReport({ names: ["=1+1"] }))[1][1], "'=1+1");
});

for (const look of ["green", "plain"]) {
  test(`${look}: every number is the data's, and every formula gives the result stored with it`, async () => {
    const report = sampleReport();
    const book = await readBook(await buildWorkbook(report, look));
    const sheet = book.getWorksheet("Daily summary");
    const cell = (row, heading) => sheet.getCell(row, columnOf(sheet, 4, heading));
    const money = { Sales: "sales", Cash: "cash", MoMo: "momo", "Given on credit": "credit", "Debts paid": "debtsPaid", Returned: "returned", "Money spent": "spent", "Estimated profit": "profit" };
    report.rows.forEach((row, index) => {
      const number = 5 + index;
      assert.equal(cell(number, "Date").value.toISOString(), `${row.date}T00:00:00.000Z`);
      assert.equal(cell(number, "Day").value, row.day);
      assert.equal(cell(number, "Shop").value, row.shop);
      for (const [heading, key] of Object.entries(money)) near(shownIn(cell(number, heading)), row[key] / 100, `${row.date} ${row.shop} ${heading}`);
      assert.deepEqual([cell(number, "Profit counted on").value, cell(number, "Number of sales").value, cell(number, "Currency").value], [row.countedOn ?? "–", row.salesCount, "GHS"]);
    });
    const last = 4 + report.rows.length;
    const totalRow = look === "plain" ? last + 1 : last + 2;
    for (const [heading, key] of Object.entries(money)) near(shownIn(cell(totalRow, heading)), total(report.rows, key) / 100, `total ${heading}`);
    assert.equal(shownIn(cell(totalRow, "Number of sales")), total(report.rows, "salesCount"));
    assert.equal(cell(totalRow, "Profit counted on").value, null, "no total of a percentage");

    const byShop = book.getWorksheet("By shop");
    const header = look === "plain" ? 4 : 3;
    const at = (row, heading) => shownIn(byShop.getCell(row, columnOf(byShop, header, heading)));
    report.shops.forEach((name, index) => {
      const row = header + 1 + index;
      const rows = report.rows.filter(({ shop }) => shop === name);
      assert.equal(at(row, "Shop"), name);
      for (const heading of ["Sales", "Given on credit", "Debts paid", "Returned", "Money spent", "Estimated profit"]) near(at(row, heading), total(rows, money[heading]) / 100, `${name} ${heading}`);
      near(at(row, "Best day (sales)"), Math.max(...rows.map(({ sales }) => sales)) / 100, `${name} best day`);
      near(at(row, "Profit per 100 of sales"), (total(rows, "profit") / total(rows, "sales")) * 100, `${name} per 100`);
      if (look === "plain") near(at(row, "Share of sales"), total(rows, "sales") / total(report.rows, "sales"), `${name} share`);
    });
    near(at(header + 4, "Sales"), total(report.rows, "sales") / 100, "all shops");

    let formulas = 0;
    for (const on of book.worksheets) {
      on.eachRow((row) => row.eachCell((one) => {
        if (!one.formula) return;
        formulas += 1;
        assert.equal(typeof one.result, "number", `${on.name} ${one.address}: a result is stored`);
        near(calculate(book, on, one.formula), one.result, `${on.name} ${one.address} ${one.formula}`);
      }));
    }
    assert.ok(formulas > report.rows.length + 8 + 4 * 6, `${formulas} formulas`);
  });

  test(`${look}: without profit there is no profit anywhere in the file`, async () => {
    const book = await readBook(await buildWorkbook(sampleReport({ profit: false }), look));
    for (const text of allTexts(book)) assert.doesNotMatch(text, /profit/i);
    assert.deepEqual(book.getWorksheet("Daily summary").conditionalFormattings, []);
  });

  test(`${look}: one shop: no By shop sheet, its name in the title, and nothing about choosing a shop`, async () => {
    const book = await readBook(await buildWorkbook(sampleReport({ names: ["Adum shop"] }), look));
    assert.deepEqual(book.worksheets.map(({ name }) => name), ["Daily summary", "Read me"]);
    const sheet = book.getWorksheet("Daily summary");
    assert.equal(sheet.getCell("A1").value, look === "plain" ? "Daily summary, Adum shop" : "Daily summary: Adum shop");
    assert.equal(sheet.getCell("A2").value, "8 Dec 2026 to 21 Dec 2026  ·  1 shop  ·  one row per shop per day");
    assert.doesNotMatch(allTexts(book).join("\n"), /one shop|all shops|By shop/i);
  });
}

// Two shops sold six breads of 12.00 (cost 9.00) on Tuesday; on Wednesday two came back for cash, and three off a debt.
const when = (day) => new Date(2026, 11, day, 9).getTime();
const breads = (more) => sale({ amountPesewas: 7_200, createdAt: when(8), items: [saleLine({ quantity: 6, unitPricePesewas: 1_200, cost: 900 }, { saved: true })], ...more });
const giveBack = (id, sold, quantity, offDebtPesewas) => ({
  id, ...returnRecord({
    sale: sold, offDebtPesewas, paidBackPesewas: quantity * 1_200 - offDebtPesewas, paidBackMethod: "cash", now: when(9),
    lines: [{ lineIndex: 0, productId: productIdFor(1), quantityMilli: quantity * 1_000, refundPesewas: quantity * 1_200, destination: "shelf" }]
  })
});

for (const look of ["green", "plain"]) {
  test(`${look}: Returned is in the Daily summary and in By shop, and adds up`, async () => {
    const [cash, credit] = [breads(), breads({ type: "credit_sale", paymentType: "credit", customerId: "ama", debtId: "debt", creditExtendedPesewas: 7_200, signedAmountPesewas: 7_200 })];
    const recordsOf = async (...records) => {
      await db.transactions.clear();
      await db.transactions.bulkPut(records);
      return getFinancialTransactions({ start: when(8), end: when(10) }, db);
    };
    const report = dailySummary({
      shops: [
        { name: "My shop", currency: "GHS", transactions: await recordsOf(cash, giveBack("r-1", cash, 2, 0)) },
        { name: "Ama’s Shop", currency: "GHS", transactions: await recordsOf(credit, giveBack("r-2", credit, 3, 3_600)) }
      ],
      period: { from: "2026-12-08", to: "2026-12-09" }, profit: true
    });
    const book = await readBook(await buildWorkbook(report, look));
    const daily = book.getWorksheet("Daily summary");
    const tableOf = (sheet, header, rows) => rows.map((row) => headingsOf(sheet, header).slice(2).map((_, index) => shownIn(sheet.getCell(row, index + 3))));
    assert.deepEqual(headingsOf(daily, 4).slice(2), ["Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Returned", "Money spent", "Estimated profit", "Profit counted on", "Number of sales", "Currency"]);
    assert.deepEqual(tableOf(daily, 4, [5, 6, 7, 8]), [
      ["My shop", 72, 72, 0, 0, 0, 0, 0, 18, 1, 1, "GHS"],
      ["Ama’s Shop", 72, 0, 0, 72, 0, 0, 0, 18, 1, 1, "GHS"],
      ["My shop", 0, 0, 0, 0, 0, 24, 24, -6, "–", 0, "GHS"],
      ["Ama’s Shop", 0, 0, 0, 0, 0, 36, 0, -9, "–", 0, "GHS"]
    ]);
    assert.equal(shownIn(daily.getCell(look === "plain" ? 9 : 10, columnOf(daily, 4, "Returned"))), 60);

    const byShop = book.getWorksheet("By shop");
    const header = look === "plain" ? 4 : 3;
    const headings = headingsOf(byShop, header);
    assert.equal(headings[headings.indexOf("Returned") - 1], "Debts paid", "in the place it has in the Daily summary");
    const returned = [1, 2, 3].map((row) => byShop.getCell(header + row, columnOf(byShop, header, "Returned")));
    assert.deepEqual(returned.map(shownIn), [24, 36, 60], "each shop, and All shops");
    for (const cell of returned) near(calculate(book, byShop, cell.formula), cell.result, cell.formula);
  });
}

test("a day with no sales: Profit counted on is a dash, never 0", async () => {
  const report = sampleReport();
  const at = report.rows.findIndex((row) => row.countedOn === null);
  assert.ok(at >= 0 && report.rows[at].sales === 0, "the sample has such a day");
  const sheet = (await readBook(await buildWorkbook(report, "plain"))).getWorksheet("Daily summary");
  assert.equal(sheet.getCell(5 + at, columnOf(sheet, 4, "Profit counted on")).value, "–");
});

test("shop names a spreadsheet could take for a rule are asked for as they are", async () => {
  const names = ["<3 Beauty", "A*B", "Plain name"];
  const book = await readBook(await buildWorkbook(sampleReport({ names }), "green"));
  const byShop = book.getWorksheet("By shop");
  const rules = [4, 5, 6].map((row) => byShop.getCell(row, 2).value.formula.replace(/^SUMIFS\([^,]+,[^,]+,/, ""));
  assert.deepEqual(rules, [
    `"="&SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($A4,"~","~~"),"*","~*"),"?","~?"))`,
    `"="&SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($A5,"~","~~"),"*","~*"),"?","~?"))`,
    "$A6)"
  ]);
  assert.deepEqual(headingsOf(byShop, 3).slice(0, 2), ["Shop", "Sales"]);
});

test("a file of one day, and an unknown look: the day once in the line under the title, drawn as Plain", async () => {
  const book = await readBook(await buildWorkbook(sampleReport({ period: { from: "2026-12-08", to: "2026-12-08" } }), "neon"));
  const sheet = book.getWorksheet("Daily summary");
  assert.equal(sheet.getCell("A1").value, "Daily summary, all shops");
  assert.equal(sheet.getCell("A2").value, "8 Dec 2026  ·  3 shops  ·  one row per shop per day");
});
