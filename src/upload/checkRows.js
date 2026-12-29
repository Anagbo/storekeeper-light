import { itemPricePesewas } from "../lib/itemPrice.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { MARK_CODES, NOTE_CODES, OUTCOMES, PROBLEM_CODES } from "./codes.js";
import { closestNameFinder, nameKey, readName } from "./names.js";
import { readMoney, readQuantity, readQuantityOfAnyUnit } from "./numbers.js";
import { readUnit } from "./unitNames.js";

const FAR_TIMES = 10;

const hasText = (cell) => String(cell ?? "").trim() !== "";

function group(entries, keyOf) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (groups.has(key)) groups.get(key).push(entry);
    else groups.set(key, [entry]);
  }
  return groups;
}

// The shop's items by compare key; deleted ones do not exist here (deletedAt as in src/db/envelope.js,
// which is not imported: this folder has no database access).
function shopItems(items, findSimilar) {
  const live = items.filter((item) => item.deletedAt === undefined || item.deletedAt === null);
  const byKey = group(live, (item) => nameKey(item.name));
  const findClosest = findSimilar ? closestNameFinder([...byKey].map(([key, [item]]) => ({ key, item }))) : () => null;
  return {
    named: (key) => byKey.get(key) ?? [],
    closest: (name) => {
      const item = findClosest(name)?.item;
      return item ? { itemId: item.id, name: item.name } : null;
    }
  };
}

const savedCost = (item) => (Number.isSafeInteger(item?.cost_price_pesewas) ? item.cost_price_pesewas : null);

const savedValues = (item) => ({ price: itemPricePesewas(item), cost: savedCost(item), warning: item.lowStockAtMilli ?? null });

// Old and new of what the row changes. An empty cell (null) never erases.
function changesOf(item, given) {
  const saved = savedValues(item);
  return Object.entries(given)
    .filter(([field, to]) => to !== null && to !== saved[field])
    .map(([field, to]) => ({ field, from: saved[field], to }));
}

function marksOf({ item, changes, price, cost }) {
  const marks = [];
  const saved = item ? savedValues(item) : { price: null, cost: null };
  const sellsFor = price ?? saved.price;
  const costs = cost ?? saved.cost;
  const moneyChanges = changes.filter(({ field }) => field !== "warning");
  if ((!item || moneyChanges.length) && sellsFor !== null && costs !== null && sellsFor < costs) {
    marks.push({ code: MARK_CODES.priceBelowCost, pricePesewas: sellsFor, costPesewas: costs });
  }
  for (const { field, from, to } of moneyChanges) {
    if (from > 0 && (to >= from * FAR_TIMES || to * FAR_TIMES <= from)) marks.push({ code: MARK_CODES.farFromBefore, field, from, to });
  }
  return marks;
}

// Reads cells and keeps the problems of one row.
function rowReader(values, { separator, marks }) {
  const problems = [];
  const keep = (field, read, details = {}) => {
    if (!read.problem) return read.value;
    problems.push({ code: read.problem, field, value: String(values[field]).trim(), ...details });
    return null;
  };
  return {
    problems,
    refuse: (code, field, details = {}) => problems.push({ code, field, ...details }),
    money: (field) => keep(field, readMoney(values[field], separator, marks)),
    // unit null: not known, so nothing is judged that depends on it.
    quantity: (field, unit) => {
      const read = unit === null ? readQuantityOfAnyUnit(values[field], separator) : readQuantity(values[field], separator, unit);
      return keep(field, read, read.problem === PROBLEM_CODES.noDecimals ? { unit } : {});
    }
  };
}

function checkItemsRow(row, shop, reader) {
  const { values, key } = row;
  const notes = [];
  const price = reader.money("price");
  if (price === 0) reader.refuse(PROBLEM_CODES.priceZero, "price", { value: values.price.trim() });
  const cost = reader.money("cost");
  const unit = readUnit(values.unit);
  if (unit === undefined) reader.refuse(PROBLEM_CODES.unitUnknown, "unit", { value: values.unit.trim() });

  const found = key ? shop.named(key) : [];
  if (found.length > 1) return { outcome: OUTCOMES.fitsTwo, notes, itemIds: found.map(({ id }) => id) };

  const [item] = found;
  if (item) {
    const itemUnit = item.unit ?? DEFAULT_UNIT;
    if (hasText(values.quantity)) notes.push({ code: NOTE_CODES.quantityNotUsed, value: values.quantity.trim() });
    if (unit && unit !== itemUnit) notes.push({ code: NOTE_CODES.unitNotUsed, value: values.unit.trim(), unit: itemUnit });
    let warning = null;
    if (item.trackStock === true) warning = reader.quantity("warning", itemUnit);
    else if (hasText(values.warning)) notes.push({ code: NOTE_CODES.warningNotUsed, value: values.warning.trim() });
    const changes = changesOf(item, { price, cost, warning });
    return {
      outcome: changes.length ? OUTCOMES.changed : OUTCOMES.same, notes, item, changes,
      read: { price, cost, unit: itemUnit, quantity: null, warning }
    };
  }

  // With an unknown unit the decimals are not judged: the unit is the one thing to correct.
  const newUnit = unit ?? DEFAULT_UNIT;
  const readAs = unit === undefined ? null : newUnit;
  const quantity = reader.quantity("quantity", readAs);
  let warning = null;
  if (hasText(values.quantity)) warning = reader.quantity("warning", readAs);
  else if (hasText(values.warning)) notes.push({ code: NOTE_CODES.warningNotUsed, value: values.warning.trim() });
  return { outcome: OUTCOMES.new, notes, changes: [], read: { price, cost, unit: newUnit, quantity, warning } };
}

function checkStockRow(row, shop, reader) {
  const { values, key, name } = row;
  // 0 means no change, like an empty cell.
  const price = reader.money("price") || null;
  const cost = reader.money("cost");
  const found = key ? shop.named(key) : [];
  const [item] = found;
  const unit = found.length === 1 ? item.unit ?? DEFAULT_UNIT : null;
  // Without one item there is no unit, so the decimals are not judged.
  const quantity = reader.quantity("quantity", unit);
  if (!hasText(values.quantity)) reader.refuse(PROBLEM_CODES.quantityMissing, "quantity");
  else if (quantity === 0) reader.refuse(PROBLEM_CODES.quantityZero, "quantity", { value: values.quantity.trim() });

  if (found.length > 1) return { outcome: OUTCOMES.fitsTwo, notes: [], itemIds: found.map(({ id }) => id) };
  if (!item) return { outcome: OUTCOMES.notFound, notes: [], closest: key ? shop.closest(name) : null };
  if (item.trackStock !== true) return { outcome: OUTCOMES.notCounted, notes: [], item };
  return {
    outcome: OUTCOMES.arrived, notes: [], item, changes: changesOf(item, { price, cost }),
    read: { price, cost, unit, quantity, warning: null }
  };
}

const LEFT_OUT = new Set([OUTCOMES.fitsTwo, OUTCOMES.notFound, OUTCOMES.notCounted]);

// An example row that was left unchanged: nothing else is said about it, and no other row is compared with it.
const exampleRow = ({ row, name }) => ({
  row, name, usable: false, outcome: null, itemId: null, values: null, changes: [],
  problems: [{ code: PROBLEM_CODES.exampleRow }], notes: [], marks: []
});

// The checked rows of a file. `rows` are { row, values: { name, price, ... as text }, example, tooWide }.
export function checkRows({ kind, rows, items, separator, marks: currency, findSimilar = true }) {
  const shop = shopItems(items, findSimilar);
  const named = rows.map((row) => {
    const { name, problem } = readName(row.values.name);
    return { ...row, name, nameProblem: problem, key: nameKey(name) };
  });
  const byKey = group(named.filter(({ key, example }) => key && !example), ({ key }) => key);

  return named.map((row) => {
    if (row.example) return exampleRow(row);
    const reader = rowReader(row.values, { separator, marks: currency });
    if (row.tooWide) reader.problems.push({ code: PROBLEM_CODES.rowTooWide });
    if (row.nameProblem) reader.problems.push(row.nameProblem);
    const twins = (byKey.get(row.key) ?? []).filter((other) => other !== row).map((other) => other.row);
    if (twins.length && kind === "items") reader.refuse(PROBLEM_CODES.nameTwice, "name", { value: row.name, rows: twins });

    const checked = kind === "items" ? checkItemsRow(row, shop, reader) : checkStockRow(row, shop, reader);
    const { problems } = reader;
    const leftOut = LEFT_OUT.has(checked.outcome);
    const usable = !problems.length && !leftOut;
    const { read, item, changes = [] } = checked;
    const lookAgain = [];
    if (usable) {
      lookAgain.push(...marksOf({ item, changes, price: read.price, cost: read.cost }));
      const similar = checked.outcome === OUTCOMES.new ? shop.closest(row.name) : null;
      if (similar) lookAgain.push({ code: MARK_CODES.similarName, ...similar });
    }
    if (twins.length && kind === "stock") lookAgain.push({ code: MARK_CODES.nameTwice, rows: twins });

    return {
      row: row.row,
      name: row.name,
      usable,
      // With a problem it is not known yet whether the row is new, the same or changed. A name that
      // cannot be used was not looked for.
      outcome: row.nameProblem || (problems.length && !leftOut) ? null : checked.outcome,
      itemId: item?.id ?? null,
      ...(checked.itemIds && { itemIds: checked.itemIds }),
      ...(checked.closest && { closest: checked.closest }),
      values: usable
        ? { pricePesewas: read.price, costPesewas: read.cost, unit: read.unit, quantityMilli: read.quantity, lowStockAtMilli: read.warning }
        : null,
      changes: usable ? changes : [],
      problems,
      notes: checked.notes,
      marks: lookAgain
    };
  });
}
