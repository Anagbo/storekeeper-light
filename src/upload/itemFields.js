import { isClockedField } from "../sync/syncedTables.js";

// What the kept old values call a field, and its name on the item.
export const ITEM_FIELDS = Object.freeze({
  pricePesewas: "defaultPricePesewas",
  costPesewas: "cost_price_pesewas",
  lowStockAtMilli: "lowStockAtMilli"
});

const STAMPS = ["uploadId", "uploadFingerprint"];

// Everything a person can change on an item, as one text: two equal texts mean that no field was changed, or that it
// was changed back. Not the on-hand, the envelope and the stamps of an upload; an empty field is the same as none.
export function itemSeal(item) {
  return JSON.stringify(Object.keys(item)
    .filter((field) => isClockedField("products", field) && !STAMPS.includes(field) && (item[field] ?? null) !== null)
    .sort()
    .map((field) => [field, item[field]]));
}
