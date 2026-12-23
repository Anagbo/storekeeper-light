// A fixed Daily summary for the export tests: 3 shops, Tuesday 8 to Monday 21 December 2026, made-up numbers, the
// same in every run. Built by dailySummary from sale records, so the file is made the way the app makes it.
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { dailySummary } from "../../src/export/dailySummary.js";
import { productIdFor, sale, saleLine } from "./builders.js";
import { randomBelow } from "./stockSteps.js";

const COSTED = productIdFor(1);
const NO_COST = productIdFor(2);
const PRODUCTS = [{ id: COSTED, cost_price_pesewas: 700 }, { id: NO_COST }];
export const SAMPLE_PERIOD = Object.freeze({ from: "2026-12-08", to: "2026-12-21" });

function recordsOf(shopNumber, size) {
  const random = randomBelow(100 + shopNumber);
  const records = [];
  for (let day = 8; day <= 21; day += 1) {
    const at = (hour) => new Date(2026, 11, day, hour).getTime();
    // The third shop sold nothing on Sunday the 13th: a day with no Profit counted on.
    const count = shopNumber === 3 && day === 13 ? 0 : size + random(size);
    for (let number = 0; number < count; number += 1) {
      // The third shop has a cost for few of its goods: well under one half of its sales.
      const costed = shopNumber !== 3 || random(4) === 0;
      const lines = costed ? [saleLine({ productId: COSTED, name: "Rice", quantity: 1 + random(6), unitPricePesewas: 1_000 }, { saved: true })] : [];
      if (!costed || random(5) < 2) lines.push(saleLine({ productId: NO_COST, name: "Soap", quantity: 1 + random(5), unitPricePesewas: 850 }, { saved: true }));
      const amountPesewas = lines.reduce((sum, line) => sum + line.total_amount, 0);
      const cash = random(4) ? amountPesewas : random(amountPesewas);
      const owe = cash < amountPesewas && random(2) ? amountPesewas - cash : 0;
      records.push(sale({
        type: owe ? "installment_sale" : "sale", amountPesewas, items: lines, createdAt: at(8 + (number % 10)),
        paymentType: owe ? "credit" : "split", cashReceivedPesewas: cash, momoReceivedPesewas: amountPesewas - cash - owe, ...(owe && { creditExtendedPesewas: owe })
      }));
    }
    if (random(3)) records.push({ id: `spent-${shopNumber}-${day}`, type: "expense", category: "transport", amountPesewas: 500 + random(6_000), paidWith: "cash", createdAt: at(12) });
    if (random(2)) records.push({ ...sale({ amountPesewas: 1_000 + random(20_000), createdAt: at(13) }), type: "income", collectionType: "debt_collection", collectionId: `collect-${shopNumber}-${day}` });
  }
  return records;
}

export const SAMPLE_NAMES = Object.freeze(["My shop", "Ama’s Shop", "Kofi’s Shop"]);
export function sampleReport({ names = SAMPLE_NAMES, profit = true, currency = "GHS", period = SAMPLE_PERIOD } = {}) {
  const shops = names.map((name, index) => ({ name, currency, products: PRODUCTS, transactions: recordsOf(index + 1, [22, 14, 9][index % 3]) }));
  return dailySummary({ shops, period, profit });
}

// The built bytes, read back by the library.
export async function readBook(bytes) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  return book;
}

export const hexOf = (colour) => colour?.argb?.slice(2);
export const fillOf = (cell) => (cell.fill?.pattern === "solid" ? hexOf(cell.fill.fgColor) : undefined);
export const inkOf = (cell) => hexOf(cell.font?.color);
// What a preview that does not calculate shows: a formula's stored result (cell.value.result leaves a stored 0 out).
export const shownIn = (cell) => (cell.formula ? cell.result : cell.value);
export const headingsOf = (sheet, row) => sheet.getRow(row).values.slice(1);
export const columnOf = (sheet, row, heading) => headingsOf(sheet, row).indexOf(heading) + 1;
export const allTexts = (book) => book.worksheets.flatMap((sheet) => {
  const texts = [sheet.name];
  sheet.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === "string") texts.push(cell.value); }));
  return texts;
});

// Works out the few kinds of formula the files have, from the cells they name: what a spreadsheet would show.
export function calculate(book, sheet, formula) {
  const value = (ref, on = sheet) => {
    const cell = on.getCell(ref.replaceAll("$", ""));
    return cell.value?.formula ? calculate(book, on, cell.value.formula) : cell.value;
  };
  const range = (text) => {
    const [, name, from, to] = /^(?:'([^']+)'!)?([$A-Z\d]+):([$A-Z\d]+)$/.exec(text);
    const on = name ? book.getWorksheet(name) : sheet;
    const [column, first] = /([A-Z]+)(\d+)/.exec(from.replaceAll("$", "")).slice(1);
    const [lastColumn, last] = /([A-Z]+)(\d+)/.exec(to.replaceAll("$", "")).slice(1);
    assert.equal(column, lastColumn, "one column");
    return Array.from({ length: last - first + 1 }, (_, index) => value(`${column}${+first + index}`, on));
  };
  // As a spreadsheet: a function over a range passes over text (a dash); + cannot add it.
  const numbers = (list) => list.filter((entry) => typeof entry === "number");
  const add = (list) => numbers(list).reduce((sum, number) => sum + number, 0);
  const plus = (list) => {
    assert.ok(list.every((entry) => typeof entry === "number"), `+ over a cell that is no number: ${formula} = ${list.join(", ")}`);
    return add(list);
  };
  let match;
  if ((match = /^([A-Z]+\d+)\+([A-Z]+\d+)\+([A-Z]+\d+)$/.exec(formula))) return plus(match.slice(1).map((ref) => value(ref)));
  if ((match = /^(?:SUBTOTAL\(109,|SUM\()([^,()]+)\)$/.exec(formula))) return add(range(match[1]));
  if ((match = /^MAX\(([^,()]+)\)$/.exec(formula))) return Math.max(0, ...numbers(range(match[1])));
  if ((match = /^(SUMIFS|_xlfn\.MAXIFS)\(([^,]+),([^,]+),(.+)\)$/.exec(formula))) {
    const wanted = value(/\$A\d+/.exec(match[4])[0]);
    const names = range(match[3]);
    const kept = range(match[2]).filter((_, index) => names[index] === wanted);
    return match[1] === "SUMIFS" ? add(kept) : Math.max(0, ...numbers(kept));
  }
  if ((match = /^IF\(([$A-Z\d]+)=0,0,([$A-Z\d]+)\/([$A-Z\d]+)(\*100)?\)$/.exec(formula))) {
    assert.equal(match[1], match[3], "never divides by zero");
    return value(match[1]) === 0 ? 0 : (value(match[2]) / value(match[3])) * (match[4] ? 100 : 1);
  }
  throw new Error(`a formula this helper does not know: ${formula}`);
}
