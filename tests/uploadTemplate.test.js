import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decodeUpload } from "../src/upload/readFile.js";
import { checkUploadText } from "../src/upload/readUpload.js";
import { templateText } from "../src/upload/template.js";

// Upload rules 11 and 12: the fingerprint of a file, and the template with its example rows.

const HEAD = "Item name,Selling price,Cost,Quantity,Unit,Low stock warning";
const check = (text, kind = "items", items = []) => checkUploadText(text, { kind, items });
const read = (text, kind) => check(decodeUpload(new TextEncoder().encode(text)).text, kind);
const print = (lines, kind, items) => check([HEAD, ...lines].join("\n"), kind, items).fingerprint;

test("the template: the mark for Excel, the agreed headings and two example rows", () => {
  assert.equal(templateText("items"), "\ufeffItem name,Selling price,Cost,Quantity,Unit,Low stock warning\r\n" +
    "Rice 5 kg,95.50,80.00,10,bag,2\r\nCooking oil 1 litre,32.00,27.50,24,bottle,6\r\n");
  assert.equal(templateText("stock"), "\ufeffItem name,Quantity,Cost,New selling price\r\nRice 5 kg,10,80.00,95.50\r\nCooking oil 1 litre,24,27.50,\r\n");
  assert.match(templateText("items", ";"), /^\ufeffItem name;.*\r\nRice 5 kg;95,50;80,00;10;bag;2\r\n/);
  const starter = readFileSync(new URL("../src/data/starter-items.json", import.meta.url), "utf8");
  for (const name of ["Rice 5 kg", "Cooking oil 1 litre"]) assert.ok(starter.includes(`"${name}"`), `${name} is a name the app has already`);
});

// Since 29 Dec 2026 (20:12) an unchanged example row is no longer dropped in silence: it is a row that is left out.
const examplesOf = ({ rows }) => rows.filter(({ usable, problems }) => !usable && problems.length === 1 && problems[0].code === "example_row").map(({ row }) => row);

test("a template sent back unchanged: both example rows are left out, in every separator, items and stock", () => {
  for (const kind of ["items", "stock"]) {
    for (const separator of [",", ";", "\t"]) {
      const result = read(templateText(kind, separator), kind);
      assert.equal(result.ok, true, `${kind} ${separator}`);
      assert.deepEqual([result.rows.length, examplesOf(result)], [2, [2, 3]], `${kind} ${separator}`);
      assert.equal("skipped" in result, false, "nothing is dropped beside the rows");
    }
  }
});

test("unchanged example rows are left out, also after Excel rewrote them; a changed one is a row", () => {
  const cases = [
    ["as they were", "Rice 5 kg,95.50,80.00,10,bag,2", true],
    ["zeros gone, as Excel saves them", "Rice 5 kg,95.5,80,10,bag,2", true],
    ["another price", "Rice 5 kg,96,80,10,bag,2", false],
    ["another name", "Rice 10 kg,95.5,80,10,bag,2", false]
  ];
  for (const [what, line, example] of cases) {
    const result = check([HEAD, line, "Milo,5,4,3,,"].join("\n"));
    assert.deepEqual(examplesOf(result), example ? [2] : [], what);
    assert.deepEqual(result.rows.map(({ row, usable }) => [row, usable]), [[2, !example], [3, true]], what);
  }
  const withoutCost = check("Quantity,Item name,Selling price\n10,Rice 5 kg,95.5\n3,Milo,5");
  assert.deepEqual(examplesOf(withoutCost), [2], "a column was taken out and the others moved");
  assert.deepEqual(check("Item name\nRice 5 kg").rows.map(({ name, usable }) => [name, usable]), [["Rice 5 kg", true]], "a list of names has no examples");
});

test("an example row is compared with nothing: not with a row of that name, nor with an item of the shop", () => {
  const lines = [HEAD, "Rice 5 kg,95.50,80.00,10,bag,2", "Rice 5 kg,96,80,10,bag,2"].join("\n");
  const shop = [{ id: "a", name: "Rice 5 kg", unit: "bag", trackStock: true, defaultPricePesewas: 100, cost_price_pesewas: 90, lowStockAtMilli: null }];
  for (const items of [[], shop]) {
    const [example, own] = check(lines, "items", items).rows;
    assert.deepEqual([example.usable, example.outcome, example.itemId, example.marks], [false, null, null, []]);
    assert.deepEqual([own.usable, own.problems, own.outcome], [true, [], items.length ? "changed" : "new"]);
  }
});

test("example rows do not count for the 500, nor for the fingerprint", () => {
  const lines = Array.from({ length: 501 }, (_, index) => `Item ${index},5,4,3,,`);
  const withExamples = (count) => check(templateText("items").slice(1) + lines.slice(0, count).join("\n"));
  assert.equal(withExamples(500).rows.length, 502);
  assert.deepEqual(withExamples(501).problem, { code: "too_many_rows", count: 501, max: 500 });
  assert.equal(withExamples(500).fingerprint, print(lines.slice(0, 500)));
});

test("the fingerprint is short and says the same for the same rows", () => {
  const base = print(["Milo,1250,8,12,pcs,3", "Gari,5,4,,,"]);
  assert.match(base, /^[0-9a-f]{16}$/);
  const same = [
    ["Gari,5,4,,,", "Milo,1250,8,12,pcs,3"],
    ['MILO ,"1,250.00",8.00,12,Piece,3', "", " gari,GHS 5,4.0,,,"]
  ];
  for (const lines of same) assert.equal(print(lines), base, lines.join(" | "));
  const other = [
    ["Milo,1250,8,13,pcs,3", "Gari,5,4,,,"], ["Milo,1250,8,12,bag,3", "Gari,5,4,,,"], ["Milo,1250,8,12,pcs,3"],
    ["Milo,1250,8,12,pcs,3", "Gari,5,4,,,", "Gari,5,4,,,"], ["Milo,8,1250,12,pcs,3", "Gari,5,4,,,"], ["Milo,1250,8,12,pcs,3", "Gari,five,4,,,"]
  ];
  assert.equal(new Set([base, ...other.map((lines) => print(lines))]).size, other.length + 1);
});

test("the fingerprint does not change when the file was saved, and items and stock differ", () => {
  const lines = ["Milo,12,8,12,pcs,3"];
  const saved = [{ id: "a", name: "Milo", unit: "piece", trackStock: true, defaultPricePesewas: 1200, cost_price_pesewas: 800, lowStockAtMilli: 3000 }];
  assert.equal(print(lines, "items", saved), print(lines));
  assert.notEqual(check("Item name,Quantity\nMilo,5", "stock").fingerprint, check("Item name,Quantity\nMilo,5", "items").fingerprint);
});

test("the fingerprint needs no crypto, so plain http gives the same", () => {
  const code = readFileSync(new URL("../src/upload/fingerprint.js", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /crypto/);
  assert.equal(print(["Milo,5,4,3,,"]), print(["Milo,5,4,3,,"]));
});
