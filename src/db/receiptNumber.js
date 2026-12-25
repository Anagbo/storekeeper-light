import Dexie from "dexie";
import { appDb } from "./appDb.js";
import { RECEIPT_NO_PATTERN, isReceiptNo } from "../lib/receiptNo.js";
import { META_KEY } from "./meta.js";

// rules_global.receipt_identity: “Receipt no. {code}-{letter}-{number}” on a sale’s text receipt.
// {code} (shopCode) and {letter} (phoneLetter) come from the SERVER in every session reply (shops[]),
// never from the synced shop thing and never made on the phone. They are kept per shop on this device
// (app database meta, one record) so they are there offline and after a sign-out. {number} is this
// phone’s running number, kept per {code}-{letter} in the shop database meta and taken in the same
// transaction as the sale save.
export const RECEIPT_IDENTITY_KEY = "receiptIdentity";
export const RECEIPT_COUNTER_KEY = "receiptCounter";
export const INVOICE_COUNTER_KEY = "invoiceCounter";

const SHOP_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;
const PHONE_LETTER = /^[A-Z]{1,2}$/;
export { RECEIPT_NO_PATTERN, isReceiptNo };

// {code}-{letter}, or null unless both are valid.
export function receiptPrefix(identity) {
  const shopCode = identity?.shopCode;
  const phoneLetter = identity?.phoneLetter;
  if (typeof shopCode !== "string" || !SHOP_CODE.test(shopCode)) return null;
  if (typeof phoneLetter !== "string" || !PHONE_LETTER.test(phoneLetter)) return null;
  return `${shopCode}-${phoneLetter}`;
}

// {prefix}-{number}, the number with at least four digits (0042, 9999, 10000); null when it would break
// the server rule.
export function formatReceiptNo(prefix, number) {
  if (typeof prefix !== "string" || !Number.isSafeInteger(number) || number < 1) return null;
  const receiptNo = `${prefix}-${String(number).padStart(4, "0")}`;
  return isReceiptNo(receiptNo) ? receiptNo : null;
}

// INV-{prefix}-{number}: the server rule for invoice_no is that of receipt_no (24 characters at most).
export function formatInvoiceNo(prefix, number) {
  return typeof prefix === "string" ? formatReceiptNo(`INV-${prefix}`, number) : null;
}

// A session reply’s shops[] (register, login, change-pin, recover, refresh, POST /v1/shops): keeps each
// shop’s phoneLetter and shopCode. A value missing or not valid keeps the one kept before. Run inside a
// transaction that includes appDb.meta, or on its own.
export async function keepReceiptIdentity(replyShops) {
  if (!Array.isArray(replyShops)) return;
  const stored = await appDb.meta.get(RECEIPT_IDENTITY_KEY);
  const shops = { ...(stored?.shops ?? {}) };
  let changed = false;
  for (const shop of replyShops) {
    if (typeof shop?.id !== "string" || !shop.id) continue;
    const entry = { ...(shops[shop.id] ?? {}) };
    if (typeof shop.phoneLetter === "string" && PHONE_LETTER.test(shop.phoneLetter) && entry.phoneLetter !== shop.phoneLetter) {
      entry.phoneLetter = shop.phoneLetter;
      changed = true;
    }
    if (typeof shop.shopCode === "string" && SHOP_CODE.test(shop.shopCode) && entry.shopCode !== shop.shopCode) {
      entry.shopCode = shop.shopCode;
      changed = true;
    }
    shops[shop.id] = entry;
  }
  if (changed) await appDb.meta.put({ key: RECEIPT_IDENTITY_KEY, shops });
}

// The kept { phoneLetter, shopCode } of a shop (either may be missing).
export async function loadReceiptIdentity(shopId) {
  const stored = await appDb.meta.get(RECEIPT_IDENTITY_KEY);
  return stored?.shops?.[shopId] ?? {};
}

// The next receipt number of this phone in `database`’s shop, or null when the phone has no letter or
// no shop code yet (the sale then has no receipt_no). Runs INSIDE the sale’s transaction, which must
// include database.meta: the counter moves with the sale, and a save that fails moves nothing, so no
// saved sale ever shares a number with another.
export const takeReceiptNo = (database) => takeNumber(database, RECEIPT_COUNTER_KEY, formatReceiptNo);

// The next invoice number of this phone, for a credit sale (rules_global.invoice): the same rules, its
// own counter.
export const takeInvoiceNo = (database) => takeNumber(database, INVOICE_COUNTER_KEY, formatInvoiceNo);

async function takeNumber(database, counterKey, format) {
  const local = await database.meta.get(META_KEY);
  const shopId = local?.shopId ?? database.shopId;
  if (!shopId) return null;
  const identity = await Dexie.waitFor(Dexie.ignoreTransaction(() => loadReceiptIdentity(shopId)));
  const prefix = receiptPrefix(identity);
  if (!prefix) return null;
  const stored = await database.meta.get(counterKey);
  const counters = { ...(stored?.counters ?? {}) };
  const last = Number.isSafeInteger(counters[prefix]) && counters[prefix] > 0 ? counters[prefix] : 0;
  const taken = format(prefix, last + 1);
  if (!taken) return null;
  counters[prefix] = last + 1;
  await database.meta.put({ key: counterKey, counters });
  return taken;
}

// Restore from backup: each counter continues from the highest number restored with its prefix (this
// phone’s and any other), never going back. Runs inside the restore transaction (includes meta).
export const raiseReceiptCounters = (database, records) =>
  raiseCounters(database, RECEIPT_COUNTER_KEY, records.map((record) => record?.receipt_no), /^(.+)-(\d+)$/);

export const raiseInvoiceCounters = (database, records) =>
  raiseCounters(database, INVOICE_COUNTER_KEY, records.map((record) => record?.invoice_no), /^INV-(.+)-(\d+)$/);

async function raiseCounters(database, counterKey, taken, pattern) {
  const highest = {};
  for (const value of taken) {
    if (!isReceiptNo(value)) continue;
    const match = pattern.exec(value);
    if (!match) continue;
    const number = Number(match[2]);
    if (Number.isSafeInteger(number) && number > (highest[match[1]] ?? 0)) highest[match[1]] = number;
  }
  if (!Object.keys(highest).length) return;
  const stored = await database.meta.get(counterKey);
  const counters = { ...(stored?.counters ?? {}) };
  for (const [prefix, number] of Object.entries(highest)) {
    if (!(Number.isSafeInteger(counters[prefix]) && counters[prefix] >= number)) counters[prefix] = number;
  }
  await database.meta.put({ key: counterKey, counters });
}
