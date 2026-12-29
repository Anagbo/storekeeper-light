import { formatGhs } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { MARK_CODES, OUTCOMES, PROBLEM_CODES } from "../upload/codes.js";
import { currencyMarks, readMoney, readQuantityOfAnyUnit } from "../upload/numbers.js";
import { readUnit } from "../upload/unitNames.js";
import { posText as t } from "./i18n.js";
import { changeWords, MARK_WORDS, NOTE_WORDS, OUTCOME_WORDS, PROBLEM_WORDS } from "./uploadWords.js";

// The rows of a read file as the check list of Upload items (95) shows them (rules_global.upload_items point 2).
// Pure: no React and no database.

// In the order of the list. tile: the count tile a group is counted under, besides All.
export const GROUPS = Object.freeze({
  leftOut: { order: 0, tag: "upload.leftOut", tone: "red", tile: "leftOut" },
  lookAgain: { order: 1, tag: "upload.lookAgain", tone: "amber", tile: "ready" },
  changed: { order: 2, tag: "upload.changed", tone: "amber", tile: "changed" },
  ready: { order: 3, tag: "upload.ready", tone: "green", tile: "ready" },
  same: { order: 4, tag: "upload.alreadyThere", tone: "neutral", tile: null }
});

export const TILES = Object.freeze(["all", "ready", "changed", "leftOut"]);

const money = (pesewas) => (pesewas === null ? "" : formatGhs(pesewas));

// The cells of a row that is left out: a value that is clear as the app writes it, any other as it was typed.
function cellsAsTyped({ problems }, { values }, { separator, country }) {
  const wrong = new Set(problems.map(({ field }) => field));
  const marks = currencyMarks(country);
  const typed = (field, read, write) => {
    const text = String(values[field] ?? "").trim();
    const { value, problem } = wrong.has(field) ? { problem: true } : read(text);
    return problem ? text : value === null ? "" : write(value);
  };
  const unit = readUnit(values.unit) ?? DEFAULT_UNIT;
  return {
    price: typed("price", (text) => readMoney(text, separator, marks), formatGhs),
    cost: typed("cost", (text) => readMoney(text, separator, marks), formatGhs),
    quantity: typed("quantity", (text) => readQuantityOfAnyUnit(text, separator), (milli) => formatQuantity(milli, unit))
  };
}

const words = (table, entries, row) => entries.map((entry) => table[entry.code]?.(entry, row)).filter(Boolean);

// The reasons a row is left out, each in its own words.
export function leftOutReasons(row) {
  const problems = words(PROBLEM_WORDS, row.problems, row);
  const outcome = OUTCOME_WORDS[row.outcome]?.(row);
  return [...new Set(outcome ? [...problems, outcome] : problems)];
}

// mayCost: set_costs. Without it no saved cost is shown, nor anything that tells how high it is, and a change of the
// cost, which the save leaves out, is no change.
function shownRow(row, source, read, mayCost) {
  const base = { row: row.row, name: row.name, fields: [] };
  if (!row.usable) {
    const cells = cellsAsTyped(row, source, read.source);
    const example = row.problems.some(({ code }) => code === PROBLEM_CODES.exampleRow);
    return { ...base, group: "leftOut", example, reasons: leftOutReasons(row), ...cells, ...(!mayCost && { cost: "" }) };
  }
  const { values } = row;
  const changes = row.changes.filter(({ field }) => mayCost || field !== "cost");
  const group = row.outcome === OUTCOMES.new
    ? (row.marks.length ? "lookAgain" : "ready")
    : changes.length ? "changed" : "same";
  // far_from_before says what the change says; a price below a saved cost tells something of that cost (a new item has
  // only the cost in the file).
  const mayCompare = mayCost || row.outcome === OUTCOMES.new;
  const marks = row.marks.filter(({ code }) => code !== MARK_CODES.farFromBefore && (mayCompare || code !== MARK_CODES.priceBelowCost));
  return {
    ...base,
    group,
    fields: changes.map(({ field }) => field),
    changesKey: JSON.stringify(changes),
    reasons: [...changes.map((change) => changeWords(change, values.unit)), ...words(MARK_WORDS, marks, row), ...words(NOTE_WORDS, row.notes, row)],
    price: money(values.pricePesewas),
    cost: mayCost ? money(values.costPesewas) : "",
    quantity: values.quantityMilli === null ? "" : formatQuantity(values.quantityMilli, values.unit)
  };
}

// { rows, counts, newItems }: the rows in the order of the list, the number on each tile, and how many new items there are.
export function uploadView(read, { mayCost }) {
  const rows = read.rows.map((row, index) => shownRow(row, read.source.rows[index], read, mayCost));
  const inTile = (tile) => rows.filter(({ group }) => GROUPS[group].tile === tile).length;
  return {
    // Equal ones stay in the order of the file.
    rows: [...rows].sort((a, b) => GROUPS[a.group].order - GROUPS[b.group].order),
    counts: { all: rows.length, ready: inTile("ready"), changed: inTile("changed"), leftOut: inTile("leftOut") },
    newItems: inTile("ready")
  };
}

export const rowsOfTile = (rows, tile) => (tile === "all" ? rows : rows.filter(({ group }) => GROUPS[group].tile === tile));

// The line under a name: with a reason only the reasons, else the price, the cost and the quantity.
export function valuesLine({ price, cost, quantity }) {
  return [price, cost && t("upload.costOf", { amount: cost }), quantity && t("upload.quantityOf", { quantity })].filter(Boolean).join(" · ");
}

// The rows of the list that a save leaves out, in the order of the file.
export const rowsLeftOut = (rows) => rows.filter(({ group }) => group === "leftOut").sort((a, b) => a.row - b.row);

// What Download rows left out gives of them: Map(row number -> its reasons). Not the example rows, which are no items.
export const downloadReasons = (out) => new Map(out.filter(({ example }) => !example).map(({ row, reasons }) => [row, reasons.join(". ")]));

// The ticks (row numbers) of an earlier reading that still stand: only on a row whose changes are the same.
export function keptTicks(ticks, before, after) {
  const now = new Map(after.map(({ row, changesKey }) => [row, changesKey]));
  return new Set(before.filter(({ row, changesKey }) => ticks.has(row) && changesKey === now.get(row)).map(({ row }) => row));
}

// What the save takes: every change of a ticked row.
export const tickedChanges = (rows, ticks) => rows.filter(({ row }) => ticks.has(row)).flatMap(({ row, fields }) => fields.map((field) => ({ row, field })));
