import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { currencyMarks, readMoney, readQuantity, readQuantityOfAnyUnit } from "../src/upload/numbers.js";
import { checkUploadText } from "../src/upload/readUpload.js";
import { readUnit } from "../src/upload/unitNames.js";
import { UNITS } from "../src/lib/units.js";

// Upload rules 6, 7 and 8: numbers from text, their limits, and units.

const GHANA = currencyMarks("GH");
const money = (text, separator = ",", marks = GHANA) => {
  const read = readMoney(text, separator, marks);
  return read.problem ?? read.value;
};
const quantity = (text, separator, unit) => {
  const read = readQuantity(text, separator, unit);
  return read.problem ?? read.value;
};
const UNCLEAR = "number_unclear";
const MANY = "too_many_decimals";

test("money: what a comma and a dot mean in a comma, a semicolon and a tab file", () => {
  // text, comma file, semicolon file, tab file
  const cases = [
    ["1250", 125_000, 125_000, 125_000],
    ["12.5", 1250, 1250, 1250],
    ["12,5", 1250, 1250, 1250],
    ["12.50", 1250, 1250, 1250],
    ["12,50", 1250, 1250, 1250],
    [".50", 50, 50, 50],
    ["1,250", 125_000, UNCLEAR, UNCLEAR],
    ["1.250", UNCLEAR, 125_000, UNCLEAR],
    ["1,250.50", 125_050, 125_050, 125_050],
    ["1.250,50", 125_050, 125_050, 125_050],
    ["1,250,000.5", 125_000_050, 125_000_050, 125_000_050],
    ["1,250,000", 125_000_000, UNCLEAR, 125_000_000],
    ["1.250.000", UNCLEAR, 125_000_000, 125_000_000],
    ["1,250.505", MANY, MANY, MANY],
    ["1.2345", MANY, MANY, MANY],
    ["1.005", UNCLEAR, 100_500, UNCLEAR],
    ["0,250", UNCLEAR, UNCLEAR, UNCLEAR],
    ["1250,500", UNCLEAR, UNCLEAR, UNCLEAR],
    ["12,50,000", UNCLEAR, UNCLEAR, UNCLEAR],
    ["1,25.50", UNCLEAR, UNCLEAR, UNCLEAR],
    ["1.250,50,5", UNCLEAR, UNCLEAR, UNCLEAR],
    ["5.", UNCLEAR, UNCLEAR, UNCLEAR],
    ["1 250", UNCLEAR, UNCLEAR, UNCLEAR],
    ["1.23E+11", UNCLEAR, UNCLEAR, UNCLEAR],
    ["=5+5", UNCLEAR, UNCLEAR, UNCLEAR],
    ["five", UNCLEAR, UNCLEAR, UNCLEAR],
    [".", UNCLEAR, UNCLEAR, UNCLEAR],
    ["", null, null, null],
    ["  ", null, null, null],
    ["0", 0, 0, 0],
    ["0.00", 0, 0, 0]
  ];
  for (const [text, ...expected] of cases) {
    assert.deepEqual([money(text, ","), money(text, ";"), money(text, "\t")], expected, JSON.stringify(text));
  }
});

test("money is never a floating-point number: 0.1 + 0.2, 1.005, and every amount of pesewas to 100 cedis", () => {
  assert.equal(money("0.1") + money("0.2"), money("0.3"));
  assert.equal(money("0.1") + money("0.2"), 30);
  assert.equal(money("1.005"), UNCLEAR, "refused, never 1.00 or 1.01");
  for (const [text, pesewas] of [["1.15", 115], ["4.35", 435], ["8.20", 820], ["19.99", 1999], ["1,005.01", 100_501], ["9,007,199,254.99", 900_719_925_499]]) {
    assert.equal(money(text), pesewas, text);
  }
  for (let pesewas = 0; pesewas <= 10_000; pesewas += 1) {
    const digits = String(pesewas).padStart(3, "0");
    assert.equal(money(`${digits.slice(0, -2)}.${digits.slice(-2)}`), pesewas);
  }
});

// The files of the save (run 2) and of the undo (run 5), which work with the database; every other file here is the reader.
const SAVES = ["itemFields.js", "oldValues.js", "refusal.js", "saveUpload.js", "undoPlan.js", "undoUpload.js"];

test("the reader never uses floats or the form's own number readers", () => {
  const folder = new URL("../src/upload/", import.meta.url);
  for (const name of readdirSync(folder)) {
    const code = readFileSync(new URL(name, folder), "utf8");
    assert.doesNotMatch(code, /parseFloat|toFixed|Math\.round|toPesewas|parseQuantityMilli|cleanQuantityText/, name);
    if (SAVES.includes(name)) continue;
    assert.doesNotMatch(code, /from "(?:\.\.\/(?!lib\/)|[^.])/, `${name}: only this folder and src/lib are imported`);
    assert.doesNotMatch(code, /from "\.\/(?:itemFields|oldValues|refusal|saveUpload|undoPlan|undoUpload)\.js"/, `${name}: the reader does not need the database`);
  }
});

test("a currency sign or code and spaces around the amount, from the country settings", () => {
  for (const text of ["GH₵1,250.50", "gh₵ 1,250.50", "₵1,250.50", "GHS 1,250.50", "ghs1,250.50", "1,250.50 GHS", "1,250.50₵", "\u00a01,250.50 ", "?1,250.50", "? 1,250.50", "GH?1,250.50"]) {
    assert.equal(money(text), 125_050, text);
  }
  const nigeria = currencyMarks("NG");
  for (const text of ["₦1,250.50", "NGN 1,250.50", "?1,250.50"]) assert.equal(money(text, ",", nigeria), 125_050, text);
  for (const text of ["$5", "₦5", "NGN 5", "5?", "??5", "GHS", "₵", "5 cedis"]) assert.equal(money(text), UNCLEAR, text);
  assert.equal(money("₵5", ",", nigeria), UNCLEAR);
  assert.equal(quantity("GHS 5", ",", "piece"), UNCLEAR, "a quantity has no currency");
});

test("negative and too high are refused", () => {
  for (const text of ["-5", "−5", "5-", "(5)", "-₵5", "₵-5", "GHS -5.50"]) assert.equal(money(text), "number_negative", text);
  assert.equal(quantity("-3", ",", "piece"), "number_negative");
  assert.equal(money("-"), UNCLEAR);
  assert.equal(money("10,000,000,000.00"), 10 ** 12, "the highest amount the server takes");
  assert.equal(money("10,000,000,000.01"), "number_too_high");
  assert.equal(money("9".repeat(40)), "number_too_high");
  assert.equal(quantity("999999999", ",", "piece"), 999_999_999_000);
  assert.equal(quantity("1000000000", ",", "piece"), "number_too_high");
  assert.equal(quantity("0000000012", ",", "piece"), 12_000);
});

test("quantities: three decimals for kg and litre with the file's decimal sign, none for the others", () => {
  const NONE = "decimals_not_allowed";
  // text, unit, comma file, semicolon file, tab file
  const cases = [
    ["12", "piece", 12_000, 12_000, 12_000],
    ["1,250", "piece", 1_250_000, UNCLEAR, UNCLEAR],
    ["1.250", "piece", UNCLEAR, 1_250_000, UNCLEAR],
    ["2.5", "piece", NONE, NONE, NONE],
    ["2,5", "bag", NONE, NONE, NONE],
    // Decimals that are all zero are a whole number; three of them still follow rule 6.
    ["5.00", "piece", 5000, 5000, 5000],
    ["5,00", "piece", 5000, 5000, 5000],
    ["5.0", "bag", 5000, 5000, 5000],
    ["1,250.00", "piece", 1_250_000, 1_250_000, 1_250_000],
    ["5.000", "piece", UNCLEAR, 5_000_000, UNCLEAR],
    ["5.01", "piece", NONE, NONE, NONE],
    ["2.5", "kg", 2500, 2500, 2500],
    ["2,25", "litre", 2250, 2250, 2250],
    ["5.00", "kg", 5000, 5000, 5000],
    // Weighed: one sign and three digits only with the file's decimal sign, never 1,000 times too high.
    ["1.250", "kg", 1250, UNCLEAR, UNCLEAR],
    ["1,250", "kg", UNCLEAR, 1250, UNCLEAR],
    ["1,250", "litre", UNCLEAR, 1250, UNCLEAR],
    ["1,250,000", "kg", 1_250_000_000, UNCLEAR, 1_250_000_000],
    ["0.125", "litre", 125, UNCLEAR, UNCLEAR],
    ["0,125", "litre", UNCLEAR, 125, UNCLEAR],
    ["1,250.125", "kg", 1_250_125, 1_250_125, 1_250_125],
    ["1.2345", "kg", MANY, MANY, MANY],
    ["5 kg", "kg", UNCLEAR, UNCLEAR, UNCLEAR],
    ["", "piece", null, null, null],
    ["0", "piece", 0, 0, 0]
  ];
  for (const [text, unit, ...expected] of cases) {
    assert.deepEqual([",", ";", "\t"].map((separator) => quantity(text, separator, unit)), expected, `${text} ${unit}`);
  }
});

test("a quantity whose unit is not known has a problem only when it has one in every unit", () => {
  const read = (text, separator) => {
    const result = readQuantityOfAnyUnit(text, separator);
    return result.problem ?? result.value;
  };
  assert.deepEqual(["1,250", "1.250", "2.5", "", "-3", "x"].map((text) => read(text, ",")), [1_250_000, 1250, 2500, null, "number_negative", UNCLEAR]);
  assert.deepEqual(["1,250", "1.250"].map((text) => read(text, ";")), [1250, 1_250_000]);
  // A stock row whose item is not there says only that.
  const [row] = checkUploadText('Item name,Quantity\nMilo,"1,250"', { kind: "stock" }).rows;
  assert.deepEqual([row.outcome, row.problems], ["not_found", []]);
  const [unknown] = checkUploadText('Item name,Quantity,Unit\nMilo,"1,250",box', { kind: "items" }).rows;
  assert.deepEqual(unknown.problems.map(({ code }) => code), ["unit_unknown"]);
});

test("the fingerprint stays the same when Excel writes 1250 as 1,250 or 5 as 5.00", () => {
  const print = (quantity) => checkUploadText(`Item name,Quantity\nMilo,${quantity}`, { kind: "stock" }).fingerprint;
  assert.equal(print('"1,250"'), print("1250"));
  assert.equal(print("5.00"), print("5"));
  assert.notEqual(print("1.250"), print("1250"));
});

test("units: the 8 codes, plurals and the fixed list; an unknown word is never a guess", () => {
  const words = {
    piece: ["piece", "Pieces", "PCS", "pc", "p c s", "pcs."],
    kg: ["kg", "KGS", " Kilo ", "kilograms"],
    litre: ["litre", "Litres", "liter", "L", "ltr", "ltrs"],
    pack: ["pack", "Packs", "packet", "pkt"],
    bag: ["bag", "BAGS"],
    dozen: ["dozen", "dozens", "doz"],
    bottle: ["bottle", "Bottles", "btl"],
    other: ["other", "Others"]
  };
  assert.deepEqual(Object.keys(words), [...UNITS]);
  for (const [unit, list] of Object.entries(words)) for (const word of list) assert.equal(readUnit(word), unit, word);
  assert.equal(readUnit("  "), null);
  for (const word of ["box", "carton", "g", "ml", "5", "constructor", "kgg"]) assert.equal(readUnit(word), undefined, word);
});
