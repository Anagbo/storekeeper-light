import Dexie from "dexie";

export const db = new Dexie("StoreKeeperLight");

// Data model 1B, clean slate (backend-and-sync-design.md section 14): every record made before v15
// is test data and is wiped once. Dexie cannot change a primary key in place (products went from
// "++id" numbers to string UUID v7 ids), so the wipe takes two steps that run in one upgrade:
// 14.5 drops every old table, 15 creates the new ones empty. A device below 15 runs both; a new
// install creates the v15 tables directly; a device already on 15 or later runs neither, so the wipe
// can never happen again.
//
// v15 is the last destructive version; every later change must keep data.
const WIPED_TABLES = [
  "products", "transactions", "debts", "customers", "settings", "payments",
  "suppliers", "planPayments", "draftSales", "reminders"
];

db.version(14.5).stores(Object.fromEntries(WIPED_TABLES.map((name) => [name, null])));

// The v14 tables and indexes, except products: string id (UUID v7) and defaultPricePesewas.
// reminders (rules_global.reminders): one "reminder sent" event per tap on a WhatsApp reminder
// button. Local only, appended, never edited. A person is matched by customerId only (data model 1C).
export const SCHEMA_V15 = Object.freeze({
  products: "id, name, category, defaultPricePesewas, updatedAt, syncStatus, synced, [name+updatedAt], [syncStatus+updatedAt], [category+name]",
  transactions: "id, type, customerId, supplierId, createdAt, timestamp, updatedAt, syncStatus, synced, [type+createdAt], [syncStatus+createdAt], [createdAt+id], [type+timestamp], [synced+timestamp], [supplierId+createdAt]",
  debts: "id, customerId, customerName, customer_name, phone, customer_phone, status, amountPesewas, updatedAt, syncStatus, synced, [status+updatedAt], [customerName+status], [syncStatus+updatedAt], [status+updatedAt+id], [status+amountPesewas+id], [status+created_at], nextDueDate",
  customers: "id, customerId, name, nameLower, phone, totalDebtPesewas, createdAt, updatedAt",
  settings: "key",
  payments: "id, customerId, debtId, createdAt, paymentMethod, syncStatus, synced, [customerId+createdAt], [debtId+createdAt], [syncStatus+createdAt]",
  suppliers: "id, name, nameLower, phone, createdAt, updatedAt",
  planPayments: "id, planId, createdAt, status, method, [planId+createdAt]",
  draftSales: "id, status, flow, updatedAt",
  reminders: "id, customerId, nameLower, createdAt"
});

db.version(15).stores(SCHEMA_V15);

// v16 only adds the device-local meta table (one record, src/db/meta.js) and keeps all data.
export const SCHEMA_V16 = Object.freeze({ ...SCHEMA_V15, meta: "key" });

db.version(16).stores(SCHEMA_V16);

// v17 adds signatures (data model 1D, target-data-model.md section 6): an event table, one drawn
// signature per credit event or debt. The unique [targetType+targetId] index makes attach-once a rule
// of the database too. Keeps all data.
export const SCHEMA_V17 = Object.freeze({
  ...SCHEMA_V16,
  signatures: "id, &[targetType+targetId], customerId, createdAt"
});

db.version(17).stores(SCHEMA_V17);

// v18 adds stockEvents (data model 1F, target-data-model.md section 12): an event table, one record
// per stock in, count or adjustment of a tracked item. Never edited; a mistake gets a reversal event.
// Keeps all data.
export const SCHEMA_V18 = Object.freeze({
  ...SCHEMA_V17,
  stockEvents: "id, productId, kind, reversalOf, createdAt, [productId+createdAt]"
});

db.version(18).stores(SCHEMA_V18);

export const storagePersistPromise =
  typeof navigator !== "undefined" && navigator.storage?.persist
    ? navigator.storage.persist().catch((error) => {
        console.warn("Persistent storage could not be enabled.", error);
        return false;
      })
    : Promise.resolve(false);
