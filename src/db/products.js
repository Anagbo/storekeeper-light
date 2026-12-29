import { db } from "./db.js";
import { addThing, bulkAddThings, isDeleted, updateThing, writeCache } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { formatGhs, toPesewas } from "../lib/money.js";
import { cleanItemName } from "../lib/itemName.js";
import { createId, isRecordId } from "../lib/ids.js";
import { normalizeUnit, unitAllowsFraction } from "../lib/units.js";
import { QUANTITY_SCALE } from "../lib/quantity.js";
import { addStockCount, productIdsOfLines, recomputeOnHand } from "./onHand.js";
import { normalizeLevelPrices, saveLevelPrices } from "./itemPrices.js";

export function isSellableProduct(product) {
  return !isDeleted(product) && product.active !== false;
}

export async function hasSellableProduct() {
  return Boolean(await db.products.filter(isSellableProduct).first());
}

// The price comes either as text (the item forms) or as whole pesewas (the 37 number pad,
// which never builds a decimal). Either way it is checked as whole pesewas.
// What the owner paid for one (wiring 40/41 COST PRICE): integer pesewas or null. Blank text is
// null, never zero; 0 is a real cost. Undefined means "not sent": the saved cost is kept.
export function normalizeCostInput({ cost, costPricePesewas }) {
  if (costPricePesewas !== undefined) {
    if (costPricePesewas === null) return null;
    if (!Number.isSafeInteger(costPricePesewas) || costPricePesewas < 0) throw new TypeError(COST_PROBLEM);
    return costPricePesewas;
  }
  if (cost === undefined) return undefined;
  if (cost === null) return null;
  const text = String(cost).trim();
  if (!text) return null;
  const pesewas = toPesewas(text);
  if (!Number.isSafeInteger(pesewas) || pesewas < 0) throw new TypeError(COST_PROBLEM);
  return pesewas;
}

const COST_PROBLEM = "Enter a valid amount for what you paid, or leave it empty.";

export function normalizeProductInput({ name, price = "", pricePesewas: givenPesewas, cost, costPricePesewas }) {
  const cleanName = cleanItemName(name);
  const hasPesewas = givenPesewas !== undefined && givenPesewas !== null;
  const priceText = hasPesewas || givenPesewas === null ? "" : String(price ?? "").trim();
  // Blank (or null) is "not priced yet": null, never 0, like the cost price.
  const pricePesewas = hasPesewas ? givenPesewas : priceText ? toPesewas(priceText) : null;
  if (!cleanName) throw new TypeError("Enter an item name.");
  if (cleanName.length > 80) throw new TypeError("Item names must be 80 characters or fewer.");
  const notPriced = !hasPesewas && !priceText;
  if (!notPriced && (!Number.isSafeInteger(pricePesewas) || pricePesewas <= 0)) {
    throw new TypeError(`Enter a valid item price greater than ${formatGhs(0)}.`);
  }
  const costPesewas = normalizeCostInput({ cost, costPricePesewas });
  return {
    name: cleanName,
    // Whole pesewas, never cedis: "12.50" typed is 1250; blank is null (not priced yet); a typed "0"
    // is refused. Older data may hold 0 for "not priced yet": src/lib/itemPrice.js reads both.
    defaultPricePesewas: pricePesewas,
    // Absent key: updateProduct keeps the saved cost (the 37 Set price path sends no cost).
    ...(costPesewas !== undefined && { cost_price_pesewas: costPesewas })
  };
}

const STOCK_INPUT_PROBLEM = "Check how many you have and the number to tell you at.";

function checkStockQuantity(quantityMilli, unit) {
  if (quantityMilli === null) return;
  const fraction = !unitAllowsFraction(unit) && quantityMilli % QUANTITY_SCALE !== 0;
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0 || fraction) throw new TypeError(STOCK_INPUT_PROBLEM);
}

// The stock part of the item forms (40, 41); undefined = not sent, and nothing about stock changes.
// Off only turns counting off: the unit, the warning level and the stock events stay as they are.
// countedQuantityMilli is what the owner typed in "How many do I have now?" (null = not typed or not
// changed).
export function normalizeStockInput(stock) {
  if (stock === undefined) return null;
  if (typeof stock?.trackStock !== "boolean") throw new TypeError(STOCK_INPUT_PROBLEM);
  if (!stock.trackStock) return { fields: { trackStock: false }, countedQuantityMilli: null };
  const unit = normalizeUnit(stock.unit);
  const lowStockAtMilli = stock.lowStockAtMilli ?? null;
  const countedQuantityMilli = stock.countedQuantityMilli ?? null;
  checkStockQuantity(lowStockAtMilli, unit);
  checkStockQuantity(countedQuantityMilli, unit);
  return { fields: { trackStock: true, unit, lowStockAtMilli }, countedQuantityMilli };
}

// The tables one item save needs, and the stock half of it, inside that same transaction: the on-hand
// cache, then one count event for the typed number (none when it is what we already have). The level prices
// typed on the form (src/db/itemPrices.js) are saved there too: the item and its prices, or neither.
function productTables(stock, levelPrices) {
  return [
    db.products,
    ...(stock ? [db.stockEvents, db.transactions] : []),
    ...(levelPrices.length ? [db.itemPrices, db.priceLevels] : [])
  ];
}

async function saveStockOf(productId, stock) {
  if (!stock) return;
  if (!stock.fields.trackStock) {
    await writeCache(db.products, productId, { onHandMilli: undefined });
    return;
  }
  await recomputeOnHand([productId]);
  if (stock.countedQuantityMilli !== null) {
    await addStockCount({ productId, countedQuantityMilli: stock.countedQuantityMilli, skipSame: true, markOpening: true });
  }
}

// The cost snapshot for each sale line (wiring COST IS PRIVATE): the item's cost now, looked up by
// productId; null when the line has no item or the item has no cost. Old sales are never given one.
// Runs inside the sale's own transaction, so db.products must be in its table list.
// The snapshot belongs to `sell`, not `set_costs`: it is taken whenever this phone holds a cost, on
// any plan, so profit history stays whole for a later upgrade. A salesperson's phone holds no costs,
// so nothing is snapshotted there. Whether it is ever shown is view_profit's job.
export async function withCostAtSale(items) {
  const productIds = productIdsOfLines(items);
  const products = productIds.length ? await db.products.bulkGet(productIds) : [];
  const byId = new Map(products.filter(Boolean).map((product) => [product.id, product]));
  return items.map((item) => {
    const cost = byId.get(item.productId)?.cost_price_pesewas;
    return { ...item, cost_at_sale_pesewas: Number.isSafeInteger(cost) && cost >= 0 ? cost : null };
  });
}

async function assertUniqueProductName(name, excludedId) {
  const products = await db.products.toArray();
  const duplicate = products.find((product) =>
    product.id !== excludedId &&
    !isDeleted(product) &&
    product.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (duplicate) throw new TypeError("An item with this name already exists.");
}

// A new item gets its UUID v7 id and createdAt here; an edit keeps both. Also for src/upload/saveUpload.js.
export function pendingProduct(details, current = {}) {
  const now = Date.now();
  // Data model 1F: onHandMilli is a cache maintained by src/db/stock.js, so an
  // edit never writes it.
  const { onHandMilli: _cache, ...saved } = current;
  return {
    ...saved,
    ...details,
    id: current.id ?? createId(),
    category: current.category ?? details.category ?? "Other",
    // Data model 1E: every item has a unit (src/lib/units.js); a piece unless it was set.
    unit: normalizeUnit(details.unit ?? current.unit),
    // Data model 1F: stock is off unless the owner turns it on (the item form, or setTrackStock).
    trackStock: details.trackStock ?? (current.trackStock === true),
    // `active` hides an item from Sell (target-data-model.md decision 4); removal is deletedAt only.
    // No screen hides an item yet, so it is true unless it was set.
    active: current.active ?? true,
    createdAt: current.createdAt ?? now,
    updatedAt: now
  };
}

// An item save that writes a cost field also needs set_costs.
function assertCanSaveProduct(details) {
  if ("cost_price_pesewas" in details) assertCan("edit_items", "set_costs");
  else assertCan("edit_items");
}

export async function createProduct(input) {
  assertCan("edit_items");
  const details = normalizeProductInput(input);
  assertCanSaveProduct(details);
  const stock = normalizeStockInput(input.stock);
  const levelPrices = normalizeLevelPrices(input.levelPrices);
  return runTransactionWithTimeout(db, productTables(stock, levelPrices), async () => {
    await assertUniqueProductName(details.name);
    const id = await addThing(db.products, pendingProduct({ ...details, ...stock?.fields }));
    await saveStockOf(id, stock);
    await saveLevelPrices(db, id, levelPrices);
    return db.products.get(id);
  });
}

export async function updateProduct(productId, input) {
  assertCan("edit_items");
  if (!isRecordId(productId)) throw new TypeError("Choose a valid item.");
  const details = normalizeProductInput(input);
  assertCanSaveProduct(details);
  const stock = normalizeStockInput(input.stock);
  const levelPrices = normalizeLevelPrices(input.levelPrices);
  return runTransactionWithTimeout(db, productTables(stock, levelPrices), async () => {
    const current = await db.products.get(productId);
    if (!current || isDeleted(current)) throw new TypeError("This item is no longer available.");
    await assertUniqueProductName(details.name, productId);
    await updateThing(db.products, productId, pendingProduct({ ...details, ...stock?.fields }, current));
    await saveStockOf(productId, stock);
    await saveLevelPrices(db, productId, levelPrices);
    return db.products.get(productId);
  });
}

// Data model 1H-1: removing an item sets its tombstone (deletedAt); the record, its id and every sale
// and stock event that names it stay. Restoring clears the tombstone. Both are edits (updatedAt moves).
export async function removeProduct(productId, { now = Date.now() } = {}) {
  assertCan("delete_records");
  if (!isRecordId(productId)) throw new TypeError("Choose a valid item.");
  return runTransactionWithTimeout(db, [db.products], async () => {
    const current = await db.products.get(productId);
    if (!current || isDeleted(current)) throw new TypeError("This item is no longer available.");
    await updateThing(db.products, productId, {
      deletedAt: now,
      updatedAt: now
    });
  });
}

export async function restoreProduct(productId) {
  assertCan("edit_items");
  if (!isRecordId(productId)) throw new TypeError("Choose a valid item.");
  return runTransactionWithTimeout(db, [db.products], async () => {
    const current = await db.products.get(productId);
    if (!current) throw new TypeError("This item is no longer available.");
    if (!isDeleted(current)) return current;
    await assertUniqueProductName(current.name.trim(), productId);
    await updateThing(db.products, productId, {
      deletedAt: null
    });
    return db.products.get(productId);
  });
}

export async function addStarterProducts(names) {
  assertCan("edit_items");
  if (!Array.isArray(names)) throw new TypeError("Choose items from the starter list.");
  // The starter names are not in the first load; the screens that add them have loaded them already.
  const { findStarterItem, STARTER_CATEGORIES } = await import("./starterItems.js");
  const selectedItems = new Map();
  for (const entry of names) {
    const name = typeof entry === "string" ? entry.trim() : entry?.name?.trim();
    const requested = typeof entry === "string" ? undefined : entry?.category;
    const defaultCategory = STARTER_CATEGORIES.find((candidate) => findStarterItem(name, candidate.name))?.name;
    const category = requested && findStarterItem(name, requested) ? requested : defaultCategory;
    if (category && !selectedItems.has(name.toLowerCase())) {
      selectedItems.set(name.toLowerCase(), { name, category });
    }
  }
  return runTransactionWithTimeout(db, [db.products], async () => {
    const existing = await db.products.toArray();
    const existingNames = new Set(existing
      .filter((product) => !isDeleted(product))
      .map((product) => product.name.trim().toLowerCase()));
    const newItems = [...selectedItems.values()].filter((item) => !existingNames.has(item.name.toLowerCase()));
    const products = newItems.map(({ name, category }) => pendingProduct({ name, category, defaultPricePesewas: null }));
    if (products.length) await bulkAddThings(db.products, products);
    return products.length;
  });
}
