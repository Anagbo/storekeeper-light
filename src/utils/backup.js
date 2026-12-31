import { db } from "../db/db.js";
import { appDb } from "../db/appDb.js";
import { getMeta, setShopIdentity } from "../db/meta.js";
import { raiseInvoiceCounters, raiseReceiptCounters } from "../db/receiptNumber.js";
import { assertCan } from "../db/ownerOnly.js";
import { withoutBadLooks } from "../db/shopLooks.js";
import { abandonShopReplacement, beginShopReplacement, finishShopReplacement, withShopEnvelope } from "../db/shops.js";
import { isShopCountryFields, shopCountryFields, withShopCountryDefaults } from "../lib/countries.js";
import { recomputeDebtCache } from "../db/debtCache.js";
import { writeRestoredRecords } from "../db/envelope.js";
import { recomputeOnHand } from "../db/onHand.js";
import { stockEventProblem } from "./derivedStock.js";
import { HIDE_AMOUNTS_PREFERENCE, loadHideAmounts } from "../db/preferences.js";
import { REMINDER_CHANNELS } from "../db/reminders.js";
import { removedFieldOf } from "../db/removedFields.js";
import { isCreditEvent } from "../lib/creditReason.js";
import { isValidSignatureRecord } from "../lib/signature.js";

// Format v3 (data model 1D): whole records with their envelope fields, plus a shop header
// (shopId, localOwnerActorId; never deviceId), and the signatures table (v2 had signatures as fields
// on the transactions). Format v4 (data model 1E): sale lines hold quantityMilli and unit instead of a
// whole-number quantity. Format v5 (data model 1F): the stockEvents table, items with trackStock, and
// tracked sale lines with stockBeforeMilli and soldBelowZero. Format v6 (data model 1G-1): a backup is
// one shop’s, and the shop header carries the shop record (shop.record: id, name, createdAt,
// updatedAt, v), so a restore on a new phone keeps the shop name. Restore reads ONLY v6; an older file
// gets OLDER_BACKUP_MESSAGE. 1G-2 (still v6): the shop record also carries country, currency and
// currencyExponent; a record without all three is a Ghana shop, and an unknown country, or a currency
// that is not the country's, is refused. Format v7 (data model 1H-1): the shop record carries the
// envelope of a thing (shopId equal to its id, deviceId, v, deletedAt null); a removed thing carries
// its tombstone `deletedAt` (epoch ms, null while it is in use); an item's `active` only hides it
// from Sell; debts carry no total_owed, created_at or last_reminder_date and transactions no
// timestamp (src/db/removedFields.js), and a record that does is refused. Format v8 (data model 1H-2):
// the shop record carries the shop settings (MoMo and payout numbers and networks, sell mode, setup
// flag, starter categories, show estimated profit, signature threshold, large-amount limit), and a
// debt with an instalment plan carries its plan start (planStartDueDate, planStartCarryPesewas,
// planStartedAt, planStartAfterId). Restore reads ONLY v8.
export const BACKUP_FORMAT_VERSION = 8;

// A StoreKeeper backup of another format version: refused before anything is written.
export const OLDER_BACKUP_MESSAGE = "This backup was made by an older version of the app and can’t be restored. Make a new backup on the phone that has the shop’s records.";
export const OTHER_BACKUP_MESSAGE = "This backup was made by a different version of the app and can’t be restored.";

export class BackupVersionError extends TypeError {
  constructor(formatVersion) {
    const older = Number.isSafeInteger(formatVersion) && formatVersion < BACKUP_FORMAT_VERSION;
    super(older ? OLDER_BACKUP_MESSAGE : OTHER_BACKUP_MESSAGE);
    this.name = "BackupVersionError";
    this.older = older;
  }
}

// A v8 file without the shop record (shop.record, or no shop block): the app always writes it, so such a file is
// incomplete and is refused before anything is written (backlog L108).
export const INCOMPLETE_BACKUP_MESSAGE = "This backup file is incomplete, so it was not restored. Nothing on this phone was changed.";

export class BackupIncompleteError extends TypeError {
  constructor() {
    super(INCOMPLETE_BACKUP_MESSAGE);
    this.name = "BackupIncompleteError";
  }
}

// This phone already holds data for another shop: refused before anything is written.
export class BackupShopError extends Error {
  constructor() {
    super("This backup belongs to a different shop.");
    this.name = "BackupShopError";
  }
}
// signatures last: a signature is restored only once the credit it signs is on this phone.
const BACKUP_TABLES = ["transactions", "customers", "debts", "products", "payments", "suppliers", "reminders", "stockEvents", "priceLevels", "itemPrices", "signatures"];
const PRIMARY_KEYS = {
  transactions: "id",
  customers: "id",
  debts: "id",
  products: "id",
  payments: "id",
  suppliers: "id",
  reminders: "id",
  stockEvents: "id",
  priceLevels: "id",
  itemPrices: "id",
  signatures: "id"
};
// Tables a backup may leave out when it has none: they restore as empty lists. A backup made before price
// levels has neither of their tables, and restoring it leaves this phone's levels and prices as they are.
const OPTIONAL_TABLES = new Set(["payments", "suppliers", "reminders", "stockEvents", "priceLevels", "itemPrices", "signatures"]);

// The ledger is append-only: a restore may add missing rows but never change a saved one (D4).
// Debts are included so a backup cannot change a stored debt balance (Batch 6b). Reminder events
// are appended only, never edited (rules_global.reminders); so are signatures (attach-once) and
// stock events (a mistake gets a reversal event).
const LEDGER_TABLES = new Set(["transactions", "payments", "debts", "reminders", "stockEvents", "signatures"]);
// Ledger tables the restore message does not count as "already on this phone".
const QUIET_LEDGER_TABLES = new Set(["reminders", "stockEvents", "signatures"]);
const THING_TABLES = new Set(["products", "customers", "suppliers", "debts", "priceLevels", "itemPrices"]);
const TRANSACTION_TYPES = new Set([
  "sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon",
  "income", "income_reversal", "debt_payment", "expense", "supplier_payment",
  "manual_debt", "debt_adjustment", "return", "return_undo"
]);
const PAYMENT_METHODS = new Set(["cash", "momo"]);
const DEBT_STATUSES = new Set(["unpaid", "paid"]);
const RESTORE_LOG_KEY = "backupRestoreLog";
const RESTORE_LOG_LIMIT = 20;

function isPesewas(value, { positive = false } = {}) {
  return Number.isSafeInteger(value) && (positive ? value > 0 : value >= 0);
}

function validateRecordValues(tableName, record) {
  const amountFields = { transactions: ["amountPesewas", "total_amount"], payments: ["amountPesewas"], debts: ["amountPesewas"] }[tableName] ?? [];
  for (const field of amountFields) {
    const required = tableName === "payments";
    if (record[field] === undefined && !required) continue;
    if (!isPesewas(record[field], { positive: tableName === "payments" })) {
      throw new TypeError(`The backup contains a ${tableName} record with an invalid amount.`);
    }
  }
  // The amount confirmed on 62, stored next to the saved MoMo amount (brief 3.8 rule 2).
  if (record.momoConfirmedPesewas !== undefined && !isPesewas(record.momoConfirmedPesewas)) {
    throw new TypeError(`The backup contains a ${tableName} record with an invalid amount.`);
  }
  // Data model 1H-1: one source of truth per field; a record carrying a removed field is refused.
  if (removedFieldOf(tableName, record)) {
    throw new TypeError(`The backup contains a ${tableName} record with a removed field.`);
  }
  if (tableName === "transactions" && record.type !== undefined && !TRANSACTION_TYPES.has(record.type)) {
    throw new TypeError("The backup contains an unknown transaction type.");
  }
  // Paid with on spending (wiring 44/45/46): absent on older records, otherwise Cash or MoMo.
  if (tableName === "transactions" && record.paidWith !== undefined && !PAYMENT_METHODS.has(record.paidWith)) {
    throw new TypeError("The backup contains an unknown payment method.");
  }
  if (tableName === "payments" && !PAYMENT_METHODS.has(record.paymentMethod)) {
    throw new TypeError("The backup contains an unknown payment method.");
  }
  if (tableName === "debts" && record.status !== undefined && !DEBT_STATUSES.has(record.status)) {
    throw new TypeError("The backup contains an unknown debt status.");
  }
  if (tableName === "reminders" && (
    !REMINDER_CHANNELS.has(record.channel) ||
    !Number.isSafeInteger(record.createdAt) || record.createdAt <= 0 ||
    // Data model 1C/1D: a reminder is about one person, by id only (nameLower is a search aid).
    !(typeof record.customerId === "string" && record.customerId)
  )) {
    throw new TypeError("The backup contains an invalid reminder record.");
  }
  // Data model 1F: a stock event follows the same rules as one saved on the phone.
  if (tableName === "stockEvents" && (stockEventProblem(record) || !Number.isSafeInteger(record.createdAt))) {
    throw new TypeError("The backup contains an invalid stock record.");
  }
  if (tableName === "products" && record.trackStock !== undefined && typeof record.trackStock !== "boolean") {
    throw new TypeError("The backup contains an invalid item.");
  }
  if (tableName === "itemPrices" && record.pricePesewas !== undefined && record.pricePesewas !== null && !isPesewas(record.pricePesewas)) {
    throw new TypeError(`The backup contains a ${tableName} record with an invalid amount.`);
  }
  // Data model 1H-1: a thing's tombstone is null (in use) or the epoch ms it was removed.
  if (THING_TABLES.has(tableName) && record.deletedAt !== undefined && record.deletedAt !== null &&
    !(Number.isSafeInteger(record.deletedAt) && record.deletedAt > 0)) {
    throw new TypeError(`The backup contains a ${tableName} record with an invalid removal time.`);
  }
}

export function shouldRestoreBackupRecord(existing, incoming) {
  if (!existing) return true;
  if (Number.isFinite(existing.updatedAt) && Number.isFinite(incoming.updatedAt)) {
    return existing.updatedAt <= incoming.updatedAt;
  }
  return true;
}

function localTimestamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join("") + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function isIdText(value) {
  return typeof value === "string" && value.trim() !== "";
}

// v8 (data model 1H-2): the shop settings on the shop record. Each one is optional (a shop that never
// saved it uses the app's default); one of the wrong kind is refused. Not here: the two looks (appPalette,
// exportLook) are only cosmetic, so a bad one is left out and the restore goes on (withoutBadLooks).
const SHOP_SETTING_CHECKS = Object.freeze({
  momoReceivingNumber: (value) => typeof value === "string",
  momoReceivingNetwork: (value) => typeof value === "string",
  paystackPayoutNumber: (value) => typeof value === "string",
  paystackPayoutNetwork: (value) => typeof value === "string",
  sellMode: (value) => value === "numbers" || value === "items",
  posSetupCompleted: (value) => typeof value === "boolean",
  starterCategories: (value) => Array.isArray(value) && value.every((id) => typeof id === "string"),
  showEstimatedProfit: (value) => typeof value === "boolean",
  // 0 is a saved setting here: never ask (47, Signature amount).
  signatureThresholdPesewas: (value) => Number.isSafeInteger(value) && value >= 0,
  largeAmountLimitPesewas: (value) => Number.isSafeInteger(value) && value > 0,
  returnsSalespersonsAllowed: (value) => typeof value === "boolean",
  returnsDays: (value) => Number.isSafeInteger(value) && value >= 0
});

function hasValidShopSettings(record) {
  return Object.entries(SHOP_SETTING_CHECKS).every(([field, check]) => record[field] === undefined || check(record[field]));
}

function isShopRecord(record, shopId) {
  return Boolean(record) && typeof record === "object" && !Array.isArray(record) &&
    record.id === shopId && record.shopId === shopId && isIdText(record.deviceId) && record.deletedAt === null &&
    typeof record.name === "string" &&
    Number.isFinite(record.createdAt) && Number.isFinite(record.updatedAt) && Number.isSafeInteger(record.v) &&
    isShopCountryFields(withShopCountryDefaults(record)) && hasValidShopSettings(record);
}

export function validateBackupData(backup) {
  // Recognisably a StoreKeeper backup: the app name, a formatVersion and a data block.
  if (!backup || typeof backup !== "object" || backup.app !== "StoreKeeper Light" ||
    backup.formatVersion === undefined || backup.formatVersion === null ||
    !backup.data || typeof backup.data !== "object") {
    throw new TypeError("This is not a supported StoreKeeper Light backup file.");
  }
  if (backup.formatVersion !== BACKUP_FORMAT_VERSION) throw new BackupVersionError(backup.formatVersion);
  // The shop record (v6). Every backup the app writes has it; a file without one (or without the
  // whole shop block) is incomplete and is refused here, before anything on the phone is changed.
  if (backup.shop?.record === undefined || backup.shop.record === null) throw new BackupIncompleteError();
  if (!isIdText(backup.shop.shopId) || !isIdText(backup.shop.localOwnerActorId) ||
    !isShopRecord(backup.shop.record, backup.shop.shopId)) {
    throw new TypeError("This is not a supported StoreKeeper Light backup file.");
  }
  // Optional settings section (rules_global.hide_amounts). A backup made before it existed has none.
  if (backup.settings !== undefined) {
    const { settings } = backup;
    if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
      (settings.hideAmounts !== undefined && typeof settings.hideAmounts !== "boolean")) {
      throw new TypeError("The backup contains invalid settings.");
    }
  }

  for (const tableName of BACKUP_TABLES) {
    const records = backup.data[tableName] ?? (OPTIONAL_TABLES.has(tableName) ? [] : undefined);
    if (!Array.isArray(records)) {
      throw new TypeError(`The backup is missing a valid ${tableName} record list.`);
    }
    const ids = new Set();
    for (const record of records) {
      const id = record?.[PRIMARY_KEYS[tableName]];
      if (!record || typeof record !== "object" || Array.isArray(record) || id === undefined || id === null || id === "") {
        throw new TypeError(`The backup contains an invalid record in ${tableName}.`);
      }
      if (ids.has(id)) {
        throw new TypeError(`The backup contains duplicate IDs in ${tableName}.`);
      }
      ids.add(id);
      // Since v15 every id is a string, products too (UUID v7; they were numbers before).
      if (tableName === "products" && typeof id !== "string") {
        throw new TypeError("The backup contains a product with an invalid ID.");
      }
      if (typeof id !== "string") {
        throw new TypeError(`The backup contains a ${tableName} record with an invalid ID.`);
      }
    }
  }
  const customerIds = new Set(backup.data.customers.map((record) => record.id));
  const debtIds = new Set(backup.data.debts.map((record) => record.id));
  for (const debt of backup.data.debts) {
    if (debt.customerId !== undefined && !customerIds.has(debt.customerId)) {
      throw new TypeError(`The backup contains a debt with an unknown customer ID.`);
    }
  }
  for (const payment of backup.data.payments ?? []) {
    if (payment.debtId !== undefined && !debtIds.has(payment.debtId)) {
      throw new TypeError(`The backup contains a payment with an unknown debt ID.`);
    }
  }
  const productIds = new Set(backup.data.products.map((record) => record.id));
  const stockEventIds = new Set((backup.data.stockEvents ?? []).map((record) => record.id));
  for (const event of backup.data.stockEvents ?? []) {
    if (!productIds.has(event.productId) || (event.reversalOf && !stockEventIds.has(event.reversalOf))) {
      throw new TypeError("The backup contains a stock record with an unknown item.");
    }
  }
  // Amounts, types, methods and statuses are checked after IDs and relationships. Signatures are
  // checked one by one on restore (a bad one is left out, sanitizeBackupSignatures).
  for (const tableName of BACKUP_TABLES.filter((name) => name !== "signatures")) {
    for (const record of backup.data[tableName] ?? []) validateRecordValues(tableName, record);
  }
  return { ...backup.data, payments: backup.data.payments ?? [], suppliers: backup.data.suppliers ?? [] };
}

// Every table as a list: a table the backup leaves out restores nothing.
function withOptionalTables(data) {
  return { ...data, ...Object.fromEntries([...OPTIONAL_TABLES].map((name) => [name, data[name] ?? []])) };
}

// Does this phone's shop hold records of its own? The base price level does not count: every connected
// shop has one, pulled from the server, so an otherwise empty new phone can still take another shop's backup.
async function holdsRecords(database) {
  for (const tableName of BACKUP_TABLES) {
    const table = database.table(tableName);
    const count = tableName === "priceLevels" ? await table.filter((level) => level.isBase !== true).count() : await table.count();
    if (count > 0) return true;
  }
  return false;
}

// Wiring 71 (16 Nov 2026): a signature that cannot be read (wrong shape, too many points, too large),
// that signs something that is not a credit needing a signature, or a second signature for the same
// credit, is left out; that credit restores as Not signed (or keeps the signature already here) and
// the rest of the file restores. `findTarget(targetType, targetId)` returns the credit event or debt
// as it is on this phone after the restore; `hasSignature(targetType, targetId)` says whether this
// phone already holds a signature for it. Returns the signatures to add and how many were left out.
export async function sanitizeBackupSignatures(signatures, { findTarget, hasSignature }) {
  let leftOut = 0;
  const kept = [];
  const keptTargets = new Set();
  for (const record of signatures) {
    const key = `${record?.targetType}:${record?.targetId}`;
    const target = isValidSignatureRecord(record) ? await findTarget(record.targetType, record.targetId) : null;
    const targetOk = target && target.signatureRequired === true &&
      (record.targetType === "debt" || isCreditEvent(target));
    if (!targetOk || keptTargets.has(key)) {
      leftOut += 1;
      continue;
    }
    keptTargets.add(key);
    // Attach-once: a signature already on this phone is never replaced.
    if (!(await hasSignature(record.targetType, record.targetId))) kept.push(record);
  }
  return { signatures: kept, signaturesLeftOut: leftOut };
}

// The backup object: the shop header, every table (whole records, envelope fields included), plus
// the settings section (optional on restore).
export async function buildBackup(now = new Date()) {
  assertCan("change_shop_settings");
  const meta = await getMeta(db);
  const record = withShopEnvelope(withShopCountryDefaults(await db.shop.get(meta.shopId)) ??
    { id: meta.shopId, name: "", ...shopCountryFields(), createdAt: now.getTime(), updatedAt: now.getTime() }, meta.deviceId);
  const data = {};
  await db.transaction("r", ...BACKUP_TABLES.map((tableName) => db.table(tableName)), async () => {
    for (const tableName of BACKUP_TABLES) {
      data[tableName] = await db.table(tableName).toArray();
    }
  });

  return {
    app: "StoreKeeper Light",
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    shop: { shopId: meta.shopId, localOwnerActorId: meta.localOwnerActorId, record },
    data,
    settings: { hideAmounts: await loadHideAmounts() }
  };
}

export async function exportDatabaseToJson() {
  const now = new Date();
  const backup = await buildBackup(now);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `storekeeper_backup_${localTimestamp(now)}.json`;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return backup;
}

export async function importDatabaseFromJson(jsonFile) {
  assertCan("change_shop_settings");
  if (!jsonFile || typeof jsonFile.text !== "function") {
    throw new TypeError("Choose a backup JSON file to restore.");
  }
  const contents = await jsonFile.text();
  let backup;
  try {
    backup = JSON.parse(contents);
  } catch {
    throw new TypeError("The selected file is not valid JSON.");
  }
  const data = withOptionalTables(validateBackupData(backup));
  const added = Object.fromEntries(BACKUP_TABLES.map((tableName) => [tableName, 0]));
  // Makes this device’s meta record first if it has none (its own deviceId and installId).
  const currentMeta = await getMeta(db);
  // 1G-1: another shop’s backup on a phone whose open shop is still empty (a new phone): it is
  // restored into a database of its own, which then takes the empty shop’s place. A phone that
  // holds data, or already has that shop, refuses before anything is written.
  let database = db;
  let replacement = null;
  if (currentMeta.shopId !== backup.shop.shopId) {
    if (await holdsRecords(db)) throw new BackupShopError();
    replacement = await beginShopReplacement(backup.shop.shopId);
    if (replacement?.listed) throw new BackupShopError();
    if (replacement) database = replacement.database;
  }
  const meta = await getMeta(database);
  let skippedLedgerRows = 0;
  let signaturesLeftOut = 0;
  // The shop record (the shop name) comes back unless this phone holds a newer one.
  const { record: incomingShop, leftOut: looksLeftOut } = withoutBadLooks(withShopCountryDefaults(backup.shop.record));
  try {
    await database.transaction("rw", ...BACKUP_TABLES.map((tableName) => database.table(tableName)), database.meta, database.shop, async () => {
      // A phone that already holds data for a different shop refuses before anything is written. An
      // empty phone, or the same shop, restores and takes the shop and owner from the file; the
      // phone keeps its own deviceId and installId (the same shop and owner, a new device).
      if (meta.shopId !== backup.shop.shopId && await holdsRecords(database)) throw new BackupShopError();
      await setShopIdentity(backup.shop, database);
      if (shouldRestoreBackupRecord(await database.shop.get(incomingShop.id), incomingShop)) {
        await writeRestoredRecords(database.shop, [incomingShop]);
      }
      for (const tableName of BACKUP_TABLES) {
        if (tableName === "signatures") {
          const cleaned = await sanitizeBackupSignatures(data.signatures.filter((record) => record?.id), {
            findTarget: (targetType, targetId) => (targetType === "transaction" ? database.transactions : database.debts).get(targetId),
            hasSignature: async (targetType, targetId) => Boolean(
              await database.signatures.where("[targetType+targetId]").equals([targetType, targetId]).first()
            )
          });
          signaturesLeftOut = cleaned.signaturesLeftOut;
          data.signatures = cleaned.signatures;
        }
        if (data[tableName].length) {
          const incomingRecords = ["customers", "debts"].includes(tableName)
            ? data[tableName].map((record) => ({
                ...record,
                ghanaCardNumber: record.ghanaCardNumber ?? ""
              }))
            : tableName === "transactions"
              // A restored record is sent anew, so a refusal it had on the other phone is over (refusedReturns.js).
              ? data[tableName].map(({ refused: _refused, ...record }) => record)
              : data[tableName];
          const table = database.table(tableName);
          const existingRecords = await table.bulkGet(incomingRecords.map((record) => record[PRIMARY_KEYS[tableName]]));
          const isLedger = LEDGER_TABLES.has(tableName);
          const records = incomingRecords.filter((record, index) => {
            if (isLedger && existingRecords[index]) {
              // The restore message names sales, payments and debts; a reminder already here is just kept.
              if (!QUIET_LEDGER_TABLES.has(tableName)) skippedLedgerRows += 1;
              return false;
            }
            return shouldRestoreBackupRecord(existingRecords[index], record);
          });
          if (!records.length) continue;
          await writeRestoredRecords(table, records, { add: isLedger });
          added[tableName] = records.length;
        }
      }
      // What each person owes, and each debt's balance, status and plan counts, are worked out again
      // from the events on this phone (data model 1D), never taken from the backup file (Batch 6b).
      const customerIds = new Set([
        ...data.customers.map((record) => record.id),
        ...[...data.debts, ...data.transactions, ...data.payments]
          .map((record) => record.customerId).filter((id) => typeof id === "string" && id)
      ]);
      for (const customerId of customerIds) {
        if (await database.customers.get(customerId)) await recomputeDebtCache(customerId, database);
      }
      // Data model 1F: what each tracked item has on hand is worked out again from the stock events and
      // sales on this phone, never taken from the file.
      await recomputeOnHand(null, database);
      // rules_global.receipt_identity: this phone's receipt numbers continue after the highest restored.
      await raiseReceiptCounters(database, data.transactions);
      // rules_global.invoice: so do its invoice numbers.
      await raiseInvoiceCounters(database, data.transactions);
    });
  } catch (error) {
    if (replacement?.database) await abandonShopReplacement(replacement.database);
    throw error;
  }
  if (replacement?.database) await finishShopReplacement(replacement.database);
  // Device settings (1G-1, app database), once the shop's records are in.
  await appDb.transaction("rw", appDb.settings, async () => {
    // The setting replaces the current one only when the backup carries it.
    if (typeof backup.settings?.hideAmounts === "boolean") {
      await appDb.settings.put({ key: HIDE_AMOUNTS_PREFERENCE, value: backup.settings.hideAmounts });
    }
    // Local record of each restore. Not synced: a real audit trail needs the server.
    const stored = await appDb.settings.get(RESTORE_LOG_KEY);
    let log = [];
    try {
      const parsed = JSON.parse(stored?.value ?? "[]");
      log = Array.isArray(parsed) ? parsed : [];
    } catch {
      log = [];
    }
    log.push({ restoredAt: new Date().toISOString(), exportedAt: typeof backup.exportedAt === "string" ? backup.exportedAt : "", added, skippedLedgerRows });
    await appDb.settings.put({ key: RESTORE_LOG_KEY, value: JSON.stringify(log.slice(-RESTORE_LOG_LIMIT)) });
  });
  return {
    ...Object.fromEntries(BACKUP_TABLES.map((tableName) => [tableName, data[tableName].length])),
    skippedLedgerRows,
    signaturesLeftOut,
    looksLeftOut
  };
}

// Message for the restore screen. Counts are records in the backup file; skipped
// ledger rows were already on this phone and were kept unchanged (D4).
export function describeRestoreResult(result) {
  const total = BACKUP_TABLES.reduce((sum, tableName) => sum + (Number.isSafeInteger(result?.[tableName]) ? result[tableName] : 0), 0);
  const skipped = Number.isSafeInteger(result?.skippedLedgerRows) ? result.skippedLedgerRows : 0;
  const base = `Backup restored and merged (${total} records).`;
  if (skipped === 0) return base;
  return skipped === 1
    ? `${base} 1 saved sale, payment or debt was already on this phone and was kept as it is.`
    : `${base} ${skipped} saved sales, payments or debts were already on this phone and were kept as they are.`;
}
