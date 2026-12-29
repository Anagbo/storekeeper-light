// The upload of items and stock from a CSV file: what the file may hold. The reader and the template
// download both take the headings from here. Pure data, no imports.

export const UPLOAD_KINDS = Object.freeze({ items: "items", stock: "stock" });

export const MAX_UPLOAD_BYTES = 1024 * 1024;
export const MAX_UPLOAD_ROWS = 500;
export const MAX_NAME_LENGTH = 80;

// The server refuses money above 10^12 pesewas (contract decision 23); a BigInt, like all sums here.
export const MAX_MONEY_PESEWAS = 10n ** 12n;
// The item form takes 9 whole digits (src/lib/quantity.js).
export const MAX_QUANTITY_WHOLE_DIGITS = 9;

const column = (key, heading, needed = false) => Object.freeze({ key, heading, needed });

export const UPLOAD_COLUMNS = Object.freeze({
  items: Object.freeze([
    column("name", "Item name", true),
    column("price", "Selling price"),
    column("cost", "Cost"),
    column("quantity", "Quantity"),
    column("unit", "Unit"),
    column("warning", "Low stock warning")
  ]),
  stock: Object.freeze([
    column("name", "Item name", true),
    column("quantity", "Quantity", true),
    column("cost", "Cost"),
    column("price", "New selling price")
  ])
});

// Headings that say the file is made from the other template. Unit is not one of them: a stock file may
// carry it, and it is ignored there.
export const OTHER_TEMPLATE_HEADINGS = Object.freeze({
  items: Object.freeze(["New selling price"]),
  stock: Object.freeze(["Selling price", "Low stock warning"])
});

export function uploadColumns(kind) {
  if (!Object.hasOwn(UPLOAD_COLUMNS, kind)) throw new TypeError(`Unknown upload kind: ${String(kind)}.`);
  return UPLOAD_COLUMNS[kind];
}
