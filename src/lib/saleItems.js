import { cleanItemName } from "./itemName.js";
import { isRecordId } from "./ids.js";
import { QUANTITY_SCALE, isQuantityMilli, lineTotalPesewas } from "./quantity.js";
import { DEFAULT_UNIT, normalizeUnit } from "./units.js";

// Price levels (tests/fixtures/contract/README.md): where a line's price came from.
const PRICE_SOURCES = new Set(["level", "fallback", "manual"]);

// The lines and the sale's level as a sale stores them. With a level, every line gets a priceLevelId and
// a priceSource; one the line already has stays, and a typed amount (no item) is "manual". Without a
// level the lines stay as they are.
export function withPriceLevel(lines, priceLevelId) {
  if (priceLevelId === undefined || priceLevelId === null) return lines;
  if (!isRecordId(priceLevelId)) throw new TypeError("Choose a valid price level for this sale.");
  return lines.map((line) => ({
    ...line,
    priceLevelId: line.priceLevelId ?? priceLevelId,
    priceSource: line.priceSource ?? (isRecordId(line.productId) ? "level" : "manual")
  }));
}

// Data model 1E: a sale line holds quantityMilli (1000 = 1 unit) and the unit it was sold in, never a
// whole-number quantity. Its total is lineTotalPesewas (the one rounding rule).
export function normalizeSaleItems(items) {
  if (!Array.isArray(items)) throw new TypeError("Sale items must be a list.");

  return items.map((item) => {
    const name = cleanItemName(item?.name);
    const productId = item?.productId;
    const isOtherAmount = productId === null;
    const quantityMilli = item?.quantityMilli;
    const unitPricePesewas = item?.unitPricePesewas;
    if (!name || name.length > 80 || (!isOtherAmount && !isRecordId(productId))) {
      throw new TypeError("Choose a valid item for this sale.");
    }
    let unit;
    try {
      unit = normalizeUnit(item?.unit);
    } catch {
      throw new TypeError("Choose a valid item for this sale.");
    }
    if (isOtherAmount && (name !== "Other amount" || item?.subtitle !== "From Sell" ||
      quantityMilli !== QUANTITY_SCALE || unit !== DEFAULT_UNIT)) {
      throw new TypeError("The carried sale amount is invalid.");
    }
    if (!isQuantityMilli(quantityMilli)) {
      throw new TypeError("Item quantities must be positive amounts.");
    }
    if (!Number.isSafeInteger(unitPricePesewas) || unitPricePesewas <= 0) {
      throw new TypeError("Item prices must be positive amounts.");
    }

    const total_amount = lineTotalPesewas(unitPricePesewas, quantityMilli);
    // The cost snapshot (wiring COST IS PRIVATE) is passed through when present: integer pesewas or null.
    const cost = item?.cost_at_sale_pesewas;
    if (cost !== undefined && cost !== null && (!Number.isSafeInteger(cost) || cost < 0)) {
      throw new TypeError("The item cost snapshot is invalid.");
    }
    // The price level fields are passed through when present, like the cost snapshot.
    const { priceLevelId, priceSource } = item;
    if ((priceLevelId !== undefined && !isRecordId(priceLevelId)) || (priceSource !== undefined && !PRICE_SOURCES.has(priceSource))) {
      throw new TypeError("The item price level is invalid.");
    }
    return {
      productId, name, ...(isOtherAmount ? { subtitle: item.subtitle } : {}), quantityMilli, unit, unitPricePesewas, total_amount,
      ...(cost !== undefined && { cost_at_sale_pesewas: cost }),
      ...(priceLevelId !== undefined && { priceLevelId }),
      ...(priceSource !== undefined && { priceSource })
    };
  });
}

// How many lines a sale holds: the keypad hint "{count} added." (15) and the summary row on 20
// ("{count} items in this sale") both count this way. Every line counts once, the Other amount line too.
export function saleLineCount(items) {
  return Array.isArray(items) ? items.length : 0;
}

export function totalSaleItemsPesewas(items) {
  const total = normalizeSaleItems(items).reduce((sum, item) => sum + item.total_amount, 0);
  if (!Number.isSafeInteger(total)) throw new RangeError("The sale total is too large.");
  return total;
}
