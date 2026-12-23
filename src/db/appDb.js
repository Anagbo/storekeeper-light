import Dexie from "dexie";
import { createId } from "../lib/ids.js";

// Data model 1G-1 (target-data-model.md section 13): the small database every shop on this device
// shares. Never synced.
// - settings: device settings (hide amounts, restore log, last-used plan payment method) and the
//   business keys (subscription). The sidebar and sound choices stay in localStorage (read before
//   the first render, src/pos/layout.js and src/utils/audioFeedback.js), which is per device too.
// - shops: the list of shops on this device (id, name, country code, createdAt).
// - meta: this device's id, made once ("device" record).
export const APP_DATABASE_NAME = "storekeeper-app";
export const APP_SCHEMA = Object.freeze({ settings: "key", shops: "id, createdAt", meta: "key" });

export const appDb = new Dexie(APP_DATABASE_NAME);
appDb.version(1).stores(APP_SCHEMA);

// The keys that live in appDb.settings; every other settings key belongs to the shop.
// “Skip for now” on Home's setup card (rules_global.setup_checklist): for good on this phone.
export const SETUP_CHECKLIST_SKIPPED = "setupChecklistSkipped";
export const DEVICE_SETTING_KEYS = Object.freeze(["hideAmounts", "backupRestoreLog", "planLastUsedMethod", SETUP_CHECKLIST_SKIPPED]);
export const BUSINESS_SETTING_KEYS = Object.freeze([
  "isSubscribed",
  "subscriptionExpiry",
  "lastSubscriptionReference",
  "pendingSubscriptionPayment",
  "usedSubscriptionReferences",
  "subscriptionTrialStartedAt",
  "subscriptionTrialLastObservedAt"
]);
const APP_KEYS = new Set([...DEVICE_SETTING_KEYS, ...BUSINESS_SETTING_KEYS]);

export function isAppSettingKey(key) {
  return APP_KEYS.has(key);
}

const DEVICE_KEY = "device";

// This device's id (and install id), made at first use and never changed. Every shop's meta record
// takes its deviceId from here.
export async function getDevice() {
  return appDb.transaction("rw", appDb.meta, async () => {
    const stored = await appDb.meta.get(DEVICE_KEY);
    if (stored) return stored;
    const made = { key: DEVICE_KEY, deviceId: createId(), installId: createId() };
    await appDb.meta.add(made);
    return made;
  });
}
