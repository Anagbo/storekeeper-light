import { formatGhs } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { MARK_CODES, OUTCOMES, PROBLEM_CODES } from "../upload/codes.js";
import { UPLOAD_KINDS } from "../upload/format.js";
import { currencyMarks, readMoney, readQuantityOfAnyUnit } from "../upload/numbers.js";
import { readUnit } from "../upload/unitNames.js";
import { posText as t } from "./i18n.js";
import { changeWords, MARK_WORDS, NOTE_WORDS, OUTCOME_WORDS, PROBLEM_WORDS } from "./uploadWords.js";

// The rows of a read file as the check list of Upload items (95, rules_global.upload_items point 2) and of Upload stock
// (96, rules_global.upload_stock points 3 and 4) shows them. Pure: no React and no database.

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
function cellsAsTyped({ problems }, { values }, { separator, country }, writeQuantity) {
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
    quantity: typed("quantity", (text) => readQuantityOfAnyUnit(text, separator), (milli) => writeQuantity(milli, unit))
  };
}

const words = (table, entries, row) => entries.map((entry) => table[entry.code]?.(entry, row)).filter(Boolean);

// The reasons a row is left out, each in its own words.
export function leftOutReasons(row) {
  const problems = words(PROBLEM_WORDS, row.problems, row);
  const outcome = OUTCOME_WORDS[row.outcome]?.(row);
  return [...new Set(outcome ? [...problems, outcome] : problems)];
}

// What came in a stock file, as the badge of a tile on Stock arrived.
const arrivedText = (milli, unit) => `+${formatQuantity(milli, unit)}`;

// A row of a stock file that can be saved (rules_global.upload_stock points 3 and 4). Its goods, its cost and its new
// price go together, so its one box is ticked at first, but not with a price or a cost that is 10 times off. A new cost
// alone is Ready. The line under the name says every change of the price, as only the wide table has a column for it.
function shownStockRow(base, row, changes, marks, mayCost) {
  const { values } = row;
  const price = changes.filter(({ field }) => field === "price");
  const far = marks.filter(({ code }) => code === MARK_CODES.farFromBefore);
  return {
    ...base,
    group: marks.length ? "lookAgain" : price.length ? "changed" : "ready",
    wholeRow: true,
    tickedAtFirst: far.length === 0,
    fields: price.map(({ field }) => field),
    key: JSON.stringify([row.outcome, values, changes, marks]),
    // First what is 10 times off, as that is why the box is empty; a price that is, is said by its change.
    reasons: [...price.map((change) => changeWords(change)), ...words(MARK_WORDS, far.filter(({ field }) => field !== "price"), row), ...words(MARK_WORDS, marks.filter((mark) => !far.includes(mark)), row)],
    itemId: row.itemId,
    twice: marks.some(({ code }) => code === MARK_CODES.nameTwice),
    unit: values.unit,
    addedMilli: values.quantityMilli,
    price: money(values.pricePesewas),
    cost: mayCost ? money(values.costPesewas) : "",
    quantity: arrivedText(values.quantityMilli, values.unit)
  };
}

// mayCost: set_costs. Without it no saved cost is shown, nor anything that tells how high it is, and a change of the
// cost, which the save leaves out, is no change.
function shownRow(row, source, read, mayCost) {
  const stock = read.kind === UPLOAD_KINDS.stock;
  const base = { row: row.row, name: row.name, fields: [] };
  if (!row.usable) {
    const cells = cellsAsTyped(row, source, read.source, stock ? arrivedText : formatQuantity);
    const example = row.problems.some(({ code }) => code === PROBLEM_CODES.exampleRow);
    return { ...base, group: "leftOut", example, reasons: leftOutReasons(row), ...cells, ...(!mayCost && { cost: "" }) };
  }
  const { values } = row;
  const isNew = row.outcome === OUTCOMES.new;
  const changes = row.changes.filter(({ field }) => mayCost || field !== "cost");
  // A price below a saved cost tells something of that cost (a new item has only the cost in the file).
  const marks = row.marks.filter(({ code, field }) => (code === MARK_CODES.farFromBefore
    ? changes.some((change) => change.field === field)
    : mayCost || isNew || code !== MARK_CODES.priceBelowCost));
  if (stock) return shownStockRow(base, row, changes, marks, mayCost);
  const plain = isNew ? "ready" : "changed";
  return {
    ...base,
    // Nothing to change: already there, whatever its marks.
    group: !isNew && !changes.length ? "same" : marks.length ? "lookAgain" : plain,
    // No change of an item the shop has is ticked at first, only the new items that need another look.
    tickedAtFirst: isNew,
    fields: changes.map(({ field }) => field),
    // What the person decides on: a tick stays only while this is the same.
    key: JSON.stringify([row.outcome, changes, marks]),
    // far_from_before says what the change says.
    reasons: [...changes.map((change) => changeWords(change, values.unit)), ...words(MARK_WORDS, marks.filter(({ code }) => code !== MARK_CODES.farFromBefore), row), ...words(NOTE_WORDS, row.notes, row)],
    price: money(values.pricePesewas),
    cost: mayCost ? money(values.costPesewas) : "",
    quantity: values.quantityMilli === null ? "" : formatQuantity(values.quantityMilli, values.unit)
  };
}

// { rows, counts }: the rows in the order of the list, and the number on each tile.
export function uploadView(read, { mayCost }) {
  const rows = read.rows.map((row, index) => shownRow(row, read.source.rows[index], read, mayCost));
  const inTile = (tile) => rows.filter(({ group }) => GROUPS[group].tile === tile).length;
  return {
    // Equal ones stay in the order of the file.
    rows: [...rows].sort((a, b) => GROUPS[a.group].order - GROUPS[b.group].order),
    counts: { all: rows.length, ready: inTile("ready"), changed: inTile("changed"), leftOut: inTile("leftOut") }
  };
}

export const rowsOfTile = (rows, tile) => (tile === "all" ? rows : rows.filter(({ group }) => GROUPS[group].tile === tile));

// The line under a name: with a reason only the reasons, else the price, the cost and the quantity.
export function valuesLine({ price, cost, quantity }) {
  return [price, cost && t("upload.costOf", { amount: cost }), quantity && t("upload.quantityOf", { quantity })].filter(Boolean).join(" · ");
}

// The ticks (row numbers). Changed and Look again rows have the one box; what is not ticked is not saved.
export const hasBox = ({ group }) => group === "changed" || group === "lookAgain";

export const firstTicks = (rows) => new Set(rows.filter((row) => hasBox(row) && row.tickedAtFirst).map(({ row }) => row));

// Tick all changes: not the ones that need another look, which stay as they are.
export const withAllChanges = (ticks, rows) => new Set([...ticks, ...rows.filter(({ group }) => group === "changed").map(({ row }) => row)]);

// After another reading: a row that is the same keeps its tick, or its empty box; any other starts again.
export function keptTicks(ticks, before, after) {
  const was = new Map(before.map(({ row, key }) => [row, key]));
  const first = firstTicks(after);
  return new Set(after.filter((row) => hasBox(row) && (was.get(row.row) === row.key ? ticks : first).has(row.row)).map(({ row }) => row));
}

// The number in Save {n} items.
export const countToSave = (rows, ticks) => rows.filter(({ row, group }) => group === "ready" || ticks.has(row)).length;

// What the save takes: every change of a ticked row, and the numbers of the rows without a tick. Of an items file those
// are the Look again rows; of a stock file every one with a box, as the box is for the whole row (wholeRow).
export const tickedChanges = (rows, ticks) => rows.filter(({ row }) => ticks.has(row)).flatMap(({ row, fields }) => fields.map((field) => ({ row, field })));
const notTaken = (row, ticks) => hasBox(row) && (row.wholeRow || row.group === "lookAgain") && !ticks.has(row.row);
export const untickedRows = (rows, ticks) => rows.filter((row) => notTaken(row, ticks)).map(({ row }) => row);

// The stock before and after each row of a stock file, as the line of Stock arrived writes it: Map(row number -> text).
// onHand: Map(item id -> thousandths) of the moment the list was made. An item in two rows counts on in the order of
// the file; a row without a tick says what it would give, and the next row does not count it.
export function stockSteps(rows, ticks, onHand) {
  const now = new Map(onHand);
  const steps = new Map();
  for (const row of [...rows].sort((a, b) => a.row - b.row)) {
    if (!row.wholeRow) continue;
    const before = now.get(row.itemId) ?? 0;
    const after = before + row.addedMilli;
    steps.set(row.row, `${formatQuantity(before)} → ${formatQuantity(after, row.unit)}`);
    if (!notTaken(row, ticks)) now.set(row.itemId, after);
  }
  return steps;
}

// The rows left out by a save, in the order of the file: not a plain change of an items file without a tick.
export const rowsLeftOut = (rows, ticks) => rows.filter((row) => row.group === "leftOut" || notTaken(row, ticks)).sort((a, b) => a.row - b.row);

// What Download rows left out gives of them: Map(row number -> its reasons). Not the example rows, which are no items.
export const downloadReasons = (out) => new Map(out.filter(({ example }) => !example).map(({ row, reasons }) => [row, reasons.join(". ")]));
