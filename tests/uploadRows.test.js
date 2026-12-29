import assert from "node:assert/strict";
import test from "node:test";
import { parseCells } from "../src/upload/csv.js";
import { UPLOAD_COLUMNS } from "../src/upload/format.js";
import { checkUploadText } from "../src/upload/readUpload.js";
import { templateText } from "../src/upload/template.js";

// Upload rules 2, 3 and 4: the separator, the headings, and which rows count.

const check = (text, kind = "items", items = []) => checkUploadText(text, { kind, items });
const names = (result) => result.rows.map(({ row, name }) => [row, name]);

test("cells: quotes as in Excel, with separators and line breaks inside", () => {
  const cases = [
    ["a,b\r\nc,d", [["a", "b"], ["c", "d"]]],
    ["a,b\nc,d\n", [["a", "b"], ["c", "d"]]],
    ["a,b\rc,d\r", [["a", "b"], ["c", "d"]]],
    ["a,\r\n,b", [["a", ""], ["", "b"]]],
    ["a,", [["a", ""]]],
    ['"a,b","c""d"', [["a,b", 'c"d']]],
    ['"a\r\nb",c\r\nd,e', [["a\r\nb", "c"], ["d", "e"]]],
    ['2" pipe,x', [['2" pipe', "x"]]],
    ['"1/2"" pipe",x', [['1/2" pipe', "x"]]],
    ['"",x', [["", "x"]]],
    ["a\n\nb", [["a"], [""], ["b"]]]
  ];
  for (const [text, rows] of cases) assert.deepEqual(parseCells(text, ","), { rows, openQuoteRow: null }, JSON.stringify(text));
  assert.equal(parseCells('a,b\n"c,d\ne,f', ",").openQuoteRow, 2);
});

test("comma, semicolon or tab, found in the heading line outside quotes", () => {
  const cases = [
    ["Item name,Selling price\nMilo,5", ","],
    ["Item name;Selling price\nMilo;5", ";"],
    ["Item name\tSelling price\nMilo\t5", "\t"],
    ['"a;b;c;d;e",Item name,Selling price\nx,Milo,5', ","],
    ["Notes, old, more;Item name;Selling price\nx;Milo;5", ";"],
    ["sep=;\r\nItem name;Selling price\r\nMilo;5", ";"],
    ["SEP=,\nItem name,Selling price\nMilo,5", ","],
    ["sep=\t\nItem name\tSelling price\nMilo\t5", "\t"],
    ['"sep=;"\nItem name;Selling price\nMilo;5', ";"]
  ];
  for (const [text, separator] of cases) {
    const result = check(text);
    assert.equal(result.ok, true, text);
    assert.equal(result.rows[0].name, "Milo", `${text} with ${JSON.stringify(separator)}`);
    assert.equal(result.rows[0].values.pricePesewas, 500, text);
  }
  assert.equal(check("sep=;\nItem name,Selling price\nMilo,5").problem.code, "column_missing", "sep= is obeyed, also when it is wrong");
});

test("a sep= line is not a row, so the heading stays row 1", () => {
  assert.deepEqual(names(check("sep=;\nItem name;Cost\nMilo;5")), [[2, "Milo"]]);
});

test("headings: any order, capitals and spaces do not matter, extra columns are ignored", () => {
  const { rows } = check("Shelf,  LOW   stock Warning ,unit,quantity,COST,selling  price,\u00a0Item  Name \nA,2,Bag,10,80,95,Rice");
  assert.deepEqual(rows[0].values, { pricePesewas: 9500, costPesewas: 8000, unit: "bag", quantityMilli: 10_000, lowStockAtMilli: 2000 });
  assert.equal(check("Item name\nMilo").ok, true, "the other columns are not needed");
});

test("a missing or a double heading refuses the file", () => {
  const cases = [
    ["Name,Cost\nMilo,5", "items", { code: "column_missing", fields: ["name"], headings: ["Item name"] }],
    ["Item name,Cost\nMilo,5", "stock", { code: "column_missing", fields: ["quantity"], headings: ["Quantity"] }],
    ["Milo,5", "stock", { code: "column_missing", fields: ["name", "quantity"], headings: ["Item name", "Quantity"] }],
    ["Item name,Cost,cost \nMilo,5,6", "items", { code: "column_twice", field: "cost", heading: "Cost" }],
    ["Item name,Shelf,Shelf\nMilo,5,6", "items", null]
  ];
  for (const [text, kind, problem] of cases) {
    const result = check(text, kind);
    assert.deepEqual(problem ? result : result.ok, problem ? { ok: false, problem } : true, text);
  }
});

test("a file from the other template is refused before anything else is said about it", () => {
  const wrong = (heading) => ({ ok: false, problem: { code: "wrong_kind", heading } });
  assert.deepEqual(check(templateText("stock"), "items"), wrong("New selling price"));
  assert.deepEqual(check(templateText("items", ";"), "stock"), wrong("Selling price"));
  assert.deepEqual(check("Item name, new  SELLING price \nMilo,5", "items"), wrong("New selling price"));
  assert.deepEqual(check("Item name,Low stock warning\nMilo,5", "stock"), wrong("Low stock warning"), "not that Quantity is missing");
  assert.deepEqual(check("Item name,Quantity,New selling price,Selling price\nMilo,5,6,7", "stock"), wrong("Selling price"));
  assert.equal(check("Item name,Quantity,Unit\nMilo,5,pcs", "stock").ok, true, "a Unit column alone says nothing");
});

test("the headings are the ones that were agreed", () => {
  const written = (kind) => UPLOAD_COLUMNS[kind].map(({ heading, needed }) => `${heading}${needed ? "*" : ""}`);
  assert.deepEqual(written("items"), ["Item name*", "Selling price", "Cost", "Quantity", "Unit", "Low stock warning"]);
  assert.deepEqual(written("stock"), ["Item name*", "Quantity*", "Cost", "New selling price"]);
});

test("empty rows are skipped but keep their number; a line break inside a cell is no row", () => {
  assert.deepEqual(names(check('Item name,Cost\n\nMilo,5\n,\n  ,  \n"Rice\n5 kg",81\nGari,3\n\n')), [[3, "Milo"], [6, "Rice 5 kg"], [7, "Gari"]]);
  assert.deepEqual(names(check("\n,,\nItem name,Cost\nMilo,5")), [[4, "Milo"]], "empty rows above the headings");
});

test("no rows, and a quote that never closes, refuse the file", () => {
  for (const text of ["Item name,Cost", "Item name,Cost\n,\n\n"]) assert.deepEqual(check(text), { ok: false, problem: { code: "no_rows" } });
  assert.deepEqual(check('Item name,Cost\nMilo,5\n"Pipe,6\nGari,7'), { ok: false, problem: { code: "quote_not_closed", row: 3 } });
});

test("filled cells after the last heading: the row is left out, nothing is cut", () => {
  const { rows } = check("Item name,Selling price\nMilo,1,250\nGari,5,\nBread");
  assert.deepEqual(rows.map(({ usable }) => usable), [false, true, true]);
  assert.deepEqual(rows[0].problems, [{ code: "row_too_wide" }]);
  assert.deepEqual(check("Item name\nRice, 5 kg").rows[0].problems, [{ code: "row_too_wide" }]);
});

const manyRows = (count) => `Item name,Selling price,Cost,Quantity,Unit,Low stock warning\r\n${Array.from({ length: count }, (_, index) => `Item number ${index + 1},"1,250.50",900.25,12,pcs,3\r\n\r\n`).join("")}`;

test("500 filled rows are read, against a shop of 2,000 items, within 2 seconds; 501 are refused", (t) => {
  const items = Array.from({ length: 2000 }, (_, index) => ({ id: String(index), name: `Shop item kind ${index}`, unit: "piece" }));
  const start = performance.now();
  const result = check(manyRows(500), "items", items);
  const took = performance.now() - start;
  t.diagnostic(`500 rows against 2,000 items: ${took.toFixed(0)} ms`);
  assert.equal(result.rows.length, 500);
  assert.ok(result.rows.every(({ usable }) => usable));
  assert.equal(result.rows.at(-1).row, 1000, "the blank rows count in the numbers, not in the limit");
  assert.ok(took < 2000, `${took} ms`);
  assert.deepEqual(check(manyRows(501)), { ok: false, problem: { code: "too_many_rows", count: 501, max: 500 } });
});
