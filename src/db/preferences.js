import { db } from "./db.js";
import { appDb, isAppSettingKey } from "./appDb.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { getShopRecord, updateShopFields } from "./shops.js";

// Data model 1H-2: the settings that define the shop are fields of the shop record, so they sync with
// it (field by field: a change writes only its own field and updatedAt). Read and written through
// getPreference / setPreference like any other key; the shop's `settings` table no longer holds them.
export const SHOP_SETTING_KEYS = Object.freeze([
  "momoReceivingNumber",
  "momoReceivingNetwork",
  "paystackPayoutNumber",
  "paystackPayoutNetwork",
  "sellMode",
  "posSetupCompleted",
  "starterCategories",
  "showEstimatedProfit",
  // Whole pesewas; without a value the build's default is used (signatureThresholdOf, largeAmountLimitOf).
  "signatureThresholdPesewas",
  "largeAmountLimitPesewas"
]);
const SHOP_KEYS = new Set(SHOP_SETTING_KEYS);

export function isShopSettingKey(key) {
  return SHOP_KEYS.has(key);
}

// 1G-1: a device setting or business key is read from and written to the app database (the same
// for every shop); every other key belongs to the open shop.
function settingsDatabase(key) {
  return isAppSettingKey(key) ? appDb : db;
}

export async function getPreference(key, fallback = null) {
  if (SHOP_KEYS.has(key)) return (await getShopRecord())?.[key] ?? fallback;
  const record = await settingsDatabase(key).settings.get(key);
  return record?.value ?? fallback;
}

// Several shop settings in one edit of the shop record (the MoMo number and its network together).
export async function setShopSettings(changes) {
  const keys = Object.keys(changes ?? {});
  if (!keys.length || keys.some((key) => !SHOP_KEYS.has(key))) throw new TypeError("Only shop settings can be saved on the shop.");
  await updateShopFields(changes);
  return changes;
}

export async function setPreference(key, value) {
  if (typeof key !== "string" || !key.trim()) throw new TypeError("A preference key is required.");
  if (SHOP_KEYS.has(key)) {
    await setShopSettings({ [key]: value });
    return value;
  }
  const database = settingsDatabase(key);
  return runTransactionWithTimeout(database, [database.settings], async () => {
    await database.settings.put({ key, value });
    return value;
  });
}

// rules_global.hide_amounts: one shared setting for Home (22) and My money (33). Amounts are shown
// by default; only a stored true hides them. Carried in backup and restore (settings.hideAmounts).
export const HIDE_AMOUNTS_PREFERENCE = "hideAmounts";

export async function loadHideAmounts() {
  return (await getPreference(HIDE_AMOUNTS_PREFERENCE, false)) === true;
}

export async function saveHideAmounts(hidden) {
  if (typeof hidden !== "boolean") throw new TypeError("Hide amounts must be true or false.");
  return setPreference(HIDE_AMOUNTS_PREFERENCE, hidden);
}

// The categories chosen at setup that reached the starter list (36/52), for the chips when the starter
// list is opened again from My items 39. Never set by "Skip for now" on 35 or by "Something else" only.
export const STARTER_CATEGORIES_PREFERENCE = "starterCategories";

export async function loadStarterCategories() {
  const value = await getPreference(STARTER_CATEGORIES_PREFERENCE, []);
  return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
}

export async function saveStarterCategories(categoryIds) {
  if (!Array.isArray(categoryIds) || categoryIds.some((id) => typeof id !== "string")) {
    throw new TypeError("Starter categories must be a list of category ids.");
  }
  return setPreference(STARTER_CATEGORIES_PREFERENCE, [...categoryIds]);
}

export async function saveSellMode(sellMode) {
  if (!["numbers", "items"].includes(sellMode)) {
    throw new TypeError("Choose numbers or items as the sell mode.");
  }
  return setPreference("sellMode", sellMode);
}

export async function shouldShowPosSetup() {
  if (await getPreference("posSetupCompleted", false)) return false;
  const [products, transactions, debts, customers, suppliers] = await Promise.all([
    db.products.count(),
    db.transactions.count(),
    db.debts.count(),
    db.customers.count(),
    db.suppliers.count()
  ]);
  return products + transactions + debts + customers + suppliers === 0;
}
