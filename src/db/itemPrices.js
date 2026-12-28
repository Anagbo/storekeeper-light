import { isRecordId } from "../lib/ids.js";
import { levelPriceRecord, levelPriceRecords } from "../lib/itemPrice.js";
import { addThing, isDeleted, updateThing } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";

// An item's prices per price level (tests/fixtures/contract/README.md "Price levels"): one record per item and
// level, never a second one; `deletedAt` removes the price. The base level has none: its price is the item's own.
//
// The item forms (40, 41) send one entry for each level field that was changed:
// { priceLevelId, pricePesewas }, pricePesewas null (or 0) for an emptied field.
export function normalizeLevelPrices(levelPrices = []) {
  const valid = Array.isArray(levelPrices) && levelPrices.every(({ priceLevelId, pricePesewas } = {}) =>
    isRecordId(priceLevelId) && (pricePesewas === null || (Number.isSafeInteger(pricePesewas) && pricePesewas >= 0)));
  if (!valid) throw new Error("The level prices are not valid.");
  return levelPrices;
}

// Inside the item's own save: `database.itemPrices`, `database.priceLevels` and the outbox are in its transaction.
// Records of other levels (archived ones, ones not pulled yet) are never touched.
export async function saveLevelPrices(database, productId, levelPrices) {
  if (!levelPrices.length) return;
  assertCan("manage_price_levels");
  const held = await database.itemPrices.where("productId").equals(productId).toArray();
  const base = (await database.priceLevels.toArray()).find((level) => level.isBase === true)?.id;
  for (const { priceLevelId, pricePesewas } of levelPrices) {
    if (priceLevelId === base) continue;
    const records = levelPriceRecords(held, productId, priceLevelId);
    if (!pricePesewas) {
      // Emptied: every record of the pair goes, so an older second one cannot come back as the price.
      const now = Date.now();
      for (const record of records.filter((entry) => !isDeleted(entry))) {
        await updateThing(database.itemPrices, record.id, { deletedAt: now });
      }
      continue;
    }
    const current = levelPriceRecord(held, productId, priceLevelId);
    if (current?.pricePesewas === pricePesewas) continue;
    // The pair's record, a removed one included, is used again; createdAt stays.
    const record = current ?? records[0];
    if (record) await updateThing(database.itemPrices, record.id, { pricePesewas, deletedAt: null });
    else await addThing(database.itemPrices, { productId, priceLevelId, pricePesewas });
  }
}
