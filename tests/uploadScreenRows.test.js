import assert from "node:assert/strict";
import test from "node:test";
import { FILE_CODES, MARK_CODES, NOTE_CODES, OUTCOMES, PROBLEM_CODES, SAVE_CODES, SAVE_NOTE_CODES } from "../src/upload/codes.js";
import { checkUploadText } from "../src/upload/readUpload.js";
import { leftOutText } from "../src/pos/uploadDownloads.js";
import { countToSave, downloadReasons, firstTicks, hasBox, keptTicks, leftOutReasons, rowsLeftOut, rowsOfTile, tickedChanges, untickedRows, uploadView, valuesLine, withAllChanges } from "../src/pos/uploadRows.js";
import { FILE_WORDS, MARK_WORDS, NOTE_WORDS, OUTCOME_WORDS, PROBLEM_WORDS, SAVE_NOTE_WORDS, SAVE_WORDS } from "../src/pos/uploadWords.js";

// Upload items (95): the words of every code, the check list and the file of the rows left out, without a browser.

const HEADING = "Item name,Selling price,Cost,Quantity,Unit,Low stock warning";
const product = (id, name, more = {}) => ({ id, name, unit: "piece", defaultPricePesewas: 1000, ...more });
const read = (lines, items = [], heading = HEADING) => checkUploadText([heading, ...lines].join("\n"), { kind: "items", items });
const view = (result, mayCost = true) => uploadView(result, { mayCost });
const problemWords = (code, field = "price") => PROBLEM_WORDS[code]({ code, field });

test("no code of the upload is without words, and the ones that show nothing are these", () => {
  const silent = [];
  for (const [codes, words] of [[FILE_CODES, FILE_WORDS], [PROBLEM_CODES, PROBLEM_WORDS], [OUTCOMES, OUTCOME_WORDS], [NOTE_CODES, NOTE_WORDS], [MARK_CODES, MARK_WORDS], [SAVE_CODES, SAVE_WORDS], [SAVE_NOTE_CODES, SAVE_NOTE_WORDS]]) {
    assert.deepEqual(Object.keys(words).sort(), Object.values(codes).sort());
    silent.push(...Object.keys(words).filter((code) => words[code] === null));
  }
  // The outcomes are the tags; unit_not_used has no line; date_not_valid is Upload stock's.
  assert.deepEqual(silent.sort(), ["arrived", "changed", "date_not_valid", "new", "same", "unit_not_used"]);
});

test("the words of the codes that were left to this run", () => {
  for (const code of ["number_negative", "number_too_high", "too_many_decimals", "number_unclear"]) {
    assert.deepEqual(["price", "cost", "quantity", "warning"].map((field) => problemWords(code, field)),
      ["Price is not clear", "Cost is not clear", "Quantity is not clear", "Warning is not clear"], code);
  }
  assert.equal(problemWords("decimals_not_allowed", "quantity"), "Use a whole number for the quantity");
  assert.equal(problemWords("decimals_not_allowed", "warning"), "Warning is not clear");
  for (const code of ["file_is_excel", "file_is_pdf", "file_not_text", "file_utf16", "quote_not_closed"]) {
    assert.equal(FILE_WORDS[code]({ code }, "items"), "This is not a CSV file. In Excel, choose Save as, then CSV", code);
  }
  assert.equal(FILE_WORDS.file_unreadable({}, "items"), "Could not read this file. Try again.");
  assert.equal(FILE_WORDS.wrong_kind({}, "items"), "This is a stock file. Use Upload stock.");
  assert.equal(FILE_WORDS.wrong_kind({}, "stock"), "This is an items file. Use Upload items.");
  for (const code of ["save_failed", "save_timed_out", "upload_id_used"]) assert.equal(SAVE_WORDS[code]({}), "Could not save. Nothing was changed. Try again.", code);
});

const ITEMS = [
  product("i1", "Milo", { cost_price_pesewas: 800, trackStock: true, lowStockAtMilli: 2000 }),
  product("i2", "Rice"),
  product("i3", "Sugar"),
  product("i4", "Gari")
];

test("the order of the list, the counts of the tiles and the lines", () => {
  const { rows, counts } = view(read([
    "Bread,5,,,,",
    "Gari,,,,,",
    "Milo,12,9,,,3",
    "Soap,abc,x,,,",
    "Tea,5,9,,,",
    ",5,,,,"
  ], ITEMS));
  assert.deepEqual(rows.map(({ row, group }) => [row, group]), [[5, "leftOut"], [7, "leftOut"], [6, "lookAgain"], [4, "changed"], [2, "ready"], [3, "same"]]);
  assert.deepEqual(counts, { all: 6, ready: 2, changed: 1, leftOut: 2 });
  assert.equal(countToSave(rows, firstTicks(rows)), 2);
  assert.deepEqual(rowsOfTile(rows, "ready").map(({ row }) => row), [6, 2]);
  const [soap, noName, tea, milo, bread, gari] = rows;
  assert.deepEqual(soap.reasons, ["Price is not clear", "Cost is not clear"]);
  assert.deepEqual([soap.price, soap.cost], ["abc", "x"], "a value that is not clear is shown as it was typed");
  assert.deepEqual(noName.reasons, ["No name"]);
  assert.deepEqual(tea.reasons, ["Price is below cost"]);
  assert.deepEqual(milo.reasons, ["Price was ₵10.00, now ₵12.00", "Cost was ₵8.00, now ₵9.00", "Warning was 2, now 3"]);
  assert.deepEqual(milo.fields, ["price", "cost", "warning"]);
  assert.equal(valuesLine(bread), "₵5.00");
  assert.deepEqual(gari.reasons, []);
});

test("without the right to costs: no cost, no word of it, and a changed cost is no change", () => {
  const costOnly = view(read(["Milo,10,9,,,"], ITEMS), false);
  assert.equal(costOnly.rows[0].group, "same");
  assert.equal(costOnly.rows[0].cost, "");
  assert.equal(costOnly.counts.changed, 0);
  // 7.00 is below the saved cost: a mark that would tell how high it is.
  const [cheap] = view(read(["Milo,7,,,,"], ITEMS), false).rows;
  assert.equal(cheap.group, "changed");
  assert.deepEqual(cheap.reasons, ["Price was ₵10.00, now ₵7.00"]);
});

test("the ticks: every change of a ticked row, and after another reading only the rows that are the same", () => {
  const lines = ["Milo,12,9,,,", "Rice,11,,,,", "Tea,5,9,,,", "Soap,5,9,,,"];
  const before = view(read(lines, ITEMS)).rows;
  assert.deepEqual(tickedChanges(before, new Set([2])), [{ row: 2, field: "price" }, { row: 2, field: "cost" }]);
  assert.deepEqual(tickedChanges(before, new Set()), []);
  // Milo changed meanwhile, and Soap is an item of the shop now. Tea was unticked and stays so.
  const now = view(read(lines, [{ ...ITEMS[0], defaultPricePesewas: 1100 }, ...ITEMS.slice(1), product("i9", "Soap")])).rows;
  assert.deepEqual([...keptTicks(new Set([2, 3, 5]), before, now)], [3]);
  assert.deepEqual([...keptTicks(new Set([2, 3, 4]), before, now)].sort(), [3, 4]);
});

test("look again: one box a row, a new item ticked at first, a change 10 times higher not, and Tick all leaves it alone", () => {
  // 2 new, below its cost; 3 new, nearly Sugar; 4 ten times higher; 5 a plain change; 6 plainly new; 7 the same price, below the cost.
  const items = [...ITEMS, product("i5", "Soap", { cost_price_pesewas: 1500 })];
  const { rows, counts } = view(read(["Tea,5,9,,,", "Sugarr,8,,,,", "Rice,100,,,,", "Gari,11,,,,", "Bread,5,,,,", "Soap,10,,,,"], items));
  assert.deepEqual(rows.map((row) => [row.row, row.group, hasBox(row)]), [[2, "lookAgain", true], [3, "lookAgain", true], [4, "lookAgain", true], [5, "changed", true], [6, "ready", false], [7, "same", false]]);
  assert.deepEqual(counts, { all: 6, ready: 4, changed: 1, leftOut: 0 });
  assert.deepEqual(rows[2].reasons, ["Price was ₵10.00, now ₵100.00"]);
  const first = firstTicks(rows);
  assert.deepEqual([...first], [2, 3]);
  assert.equal(countToSave(rows, first), 3);
  assert.deepEqual([...withAllChanges(first, rows)], [2, 3, 5]);
  assert.deepEqual([...withAllChanges(new Set([3, 4]), rows)], [3, 4, 5], "nor does it tick or untick another box");
  assert.equal(countToSave(rows, new Set()), 1);
  // What a save gets, and what is left out: the plain change without a tick is not.
  assert.deepEqual([tickedChanges(rows, first), untickedRows(rows, first)], [[], [4]]);
  assert.deepEqual(untickedRows(rows, new Set([4])), [2, 3]);
  assert.deepEqual([...downloadReasons(rowsLeftOut(rows, new Set([2])))], [[3, "Very close to Sugar"], [4, "Price was ₵10.00, now ₵100.00"]]);
});

const leftOutFile = (result) => {
  const { rows } = view(result);
  return leftOutText(result, downloadReasons(rowsLeftOut(rows, firstTicks(rows))));
};

test("example rows: left out with their reason and counted, but not in the file to download", () => {
  const examples = ["Rice 5 kg,95.50,80.00,10,bag,2", "Cooking oil 1 litre,32.00,27.50,24,bottle,6"];
  const none = new Set();
  const { rows, counts } = view(read([...examples, "Milo,5,,,,", "Soap,x,,,,"]));
  assert.deepEqual(rows.map(({ row, group, example }) => [row, group, example === true]), [[2, "leftOut", true], [3, "leftOut", true], [5, "leftOut", false], [4, "ready", false]]);
  assert.deepEqual([counts, countToSave(rows, none)], [{ all: 4, ready: 1, changed: 0, leftOut: 3 }, 1]);
  assert.deepEqual(rows[0].reasons, ["This is an example row. Change it to your own item."]);
  assert.deepEqual([rows[0].name, rows[0].price, rows[0].quantity], ["Rice 5 kg", "₵95.50", "10 bags"]);
  assert.deepEqual([...downloadReasons(rowsLeftOut(rows, none))], [[5, "Price is not clear"]]);
  const only = view(read(examples));
  assert.deepEqual([only.counts.all, only.counts.leftOut, countToSave(only.rows, none), downloadReasons(rowsLeftOut(only.rows, none)).size], [2, 2, 0, 0]);
});

test("the rows left out: the columns of the file, the reason last, and safe in Excel", () => {
  const result = read(["Milo,5,A1", "=SUM(A1),x,A2", '"Big, tin",y,A3', ",5,-4"], [], "Item name,Selling price,Shelf");
  assert.equal(leftOutFile(result), [
    "\ufeffItem name,Selling price,Shelf,Reason",
    "'=SUM(A1),x,A2,Price is not clear",
    '"Big, tin",y,A3,Price is not clear',
    ",5,'-4,No name",
    ""
  ].join("\r\n"));
});

test("the rows left out are read again after correcting; the reason column is ignored and not doubled", () => {
  const first = leftOutFile(read(["=Tin;x", "Tea;5"], [], "Item name;Selling price"));
  assert.match(first, /^\ufeffItem name;Selling price;Reason\r\n/);
  // readUpload takes the byte order mark off before the text is read.
  const again = checkUploadText(first.slice(1), { kind: "items", items: [] });
  assert.equal(again.ok, true);
  assert.equal(again.rows[0].name, "=Tin");
  assert.equal(leftOutFile(again), first);
  const corrected = checkUploadText(first.slice(1).replace(";x;", ";7;"), { kind: "items", items: [] });
  assert.equal(corrected.rows[0].usable, true);
  assert.equal(corrected.rows[0].values.pricePesewas, 700);
});

test("a row with too many values is still refused when it comes back as it was", () => {
  const first = leftOutFile(read(["Milo,1,250"], [], "Item name,Selling price"));
  const again = checkUploadText(first, { kind: "items", items: [] });
  assert.equal(again.rows[0].usable, false);
  assert.deepEqual(leftOutReasons(again.rows[0]), ["Too many values in this row. Check for a comma in the price"]);
});
