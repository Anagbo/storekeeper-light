import { uploadColumns } from "./format.js";
import { nameKey, readName } from "./names.js";
import { readMoney, readQuantityOfAnyUnit } from "./numbers.js";
import { readUnit } from "./unitNames.js";

const lowerText = (cell) => String(cell ?? "").trim().toLowerCase();

// What a cell says without looking at the shop's items: 12.5 and 12.50 are equal, and a cell that cannot
// be read is its own text. A quantity is read without its unit, so that no item is needed.
function plainValue(field, cell, separator, marks) {
  if (field === "name") return nameKey(readName(cell).name);
  if (field === "unit") return readUnit(cell) === undefined ? lowerText(cell) : readUnit(cell);
  const read = field === "price" || field === "cost" ? readMoney(cell, separator, marks) : readQuantityOfAnyUnit(cell, separator);
  return read.problem ? lowerText(cell) : read.value;
}

// One row as values in the order of the template, whatever the order in the file. A column that the file
// does not have is an empty cell. A new selling price of 0 means no change, like an empty one.
export function plainRow(kind, values, separator, marks) {
  return uploadColumns(kind).map(({ key }) => {
    const value = plainValue(key, values[key], separator, marks);
    return kind === "stock" && key === "price" && value === 0 ? null : value;
  });
}
