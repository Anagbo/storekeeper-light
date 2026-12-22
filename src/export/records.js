import { displayName } from "../lib/displayName.js";
import { formatTime, formatWeekdayShort } from "../lib/formatDate.js";
import { isRecordId } from "../lib/ids.js";
import { splitCountableTransactions } from "../lib/money.js";
import { DEFAULT_UNIT, isUnit } from "../lib/units.js";
import { posText as t } from "../pos/i18n.js";
import { sellerIdOf, sellerNameOf } from "../pos/myMoneyBreakdowns.js";
import { localDayKey } from "../pos/myMoneyPeriod.js";
import { isRemoved } from "../utils/whatSells.js";
import { safeText } from "./safeText.js";

// What the exported tables have in common: the names in a file, the undos of a record, and the first columns of a list
// of records. Pure: no database, no clock, no can().
//
// A shop, for every table: { name, currency, transactions, products, customers, suppliers, sellers }. transactions: the
// records of the period with every undo, as getFinancialTransactions gives them. customers and suppliers: Map(id -> name).
// sellers: { ownerId, names: Map(id -> name) }. No phone number is ever given to a table.

export const isReversal = (record) => record.type === "income_reversal";

// The undos of a record, asked for one record at a time: an undo may be made on a later day, or after the period.
export function undosIn(records) {
  const undos = new Map();
  const add = (target, record) => {
    if (!target) return;
    if (undos.has(target)) undos.get(target).push(record);
    else undos.set(target, [record]);
  };
  for (const record of records.filter(isReversal)) {
    add(record.reversalOfTransactionId, record);
    add(record.reversalOfCollectionId, record);
  }
  return ({ id, collectionId }) => [...(undos.get(id) ?? []), ...(undos.get(collectionId) ?? [])];
}

// The names as they are in the file: safe in a spreadsheet, and no two the same. The By shop sheet adds up by name
// (and does not tell capitals apart), so a second "My shop" is "My shop (2)".
export function fileNames(shops) {
  const taken = new Set();
  return shops.map(({ name }) => {
    const base = safeText(name);
    let label = base;
    for (let number = 2; taken.has(label.toLowerCase()); number += 1) label = `${base} (${number})`;
    taken.add(label.toLowerCase());
    return label;
  });
}

// Text a person typed, as a cell: safe in a spreadsheet; an empty cell (null) when there is none.
export const textCell = (text) => safeText(String(text ?? "").trim()) || null;
export const nameCell = (name) => textCell(displayName(name));

export const unitWord = (unit) => t(`stock.unit.${isUnit(unit) ? unit : DEFAULT_UNIT}`);

// An item's name of now; of one that was removed, or is not on this phone, the name saved on the line.
export const itemName = (item, saved) => (item && !isRemoved(item) && item.name) || saved;
export const itemsById = (products = []) => new Map(products.filter((product) => isRecordId(product?.id)).map((product) => [product.id, product]));

// Who a record is by, with the names of Sales by seller on My money.
export function personOf(record, { ownerId, names } = {}) {
  return nameCell(sellerNameOf(sellerIdOf(record), {
    ownerId, names, you: t("money.you"), anotherPerson: t("money.anotherPerson"), notRecorded: t("money.nameNotRecorded")
  }).name);
}

/**
 * The records of every shop that a table has rows of, as rows, oldest first. wanted(record): is it one of them.
 * rowsOf(record, { undos, shop, start }): its rows; start has the first columns (Date, Day, Time, Shop) and the last one.
 * Returns { rows, skipped }: skipped are the wanted records whose amounts do not match, left out as on the screens (the
 * Daily summary, or the screen itself, logs them).
 */
export function recordRows({ shops, period: { from, to }, wanted, rowsOf }) {
  const names = fileNames(shops);
  const skipped = [];
  const made = shops.flatMap((shop, index) => {
    const split = splitCountableTransactions(shop.transactions, { warn: false });
    skipped.push(...split.skipped.filter(wanted));
    const undosOf = undosIn(split.countable);
    return split.countable.filter(wanted).map((record) => {
      const date = localDayKey(new Date(record.createdAt));
      if (date < from || date > to) return null;
      const start = { date, day: formatWeekdayShort(date), time: formatTime(record.createdAt), shop: names[index], currency: shop.currency };
      return { at: record.createdAt, index, id: record.id, rows: rowsOf(record, { undos: undosOf(record), shop, start }) };
    }).filter(Boolean);
  });
  made.sort((left, right) => left.at - right.at || left.index - right.index || (left.id < right.id ? -1 : 1));
  return { rows: made.flatMap(({ rows }) => rows), skipped };
}

// The columns every list of records starts with.
export const RECORD_COLUMNS = Object.freeze([
  { key: "date", heading: "Date", type: "date" },
  { key: "day", heading: "Day", type: "day", csv: false },
  { key: "time", heading: "Time", type: "time" },
  { key: "shop", heading: "Shop", type: "shop" }
].map(Object.freeze));
export const CURRENCY_COLUMN = Object.freeze({ key: "currency", heading: "Currency", type: "code" });
