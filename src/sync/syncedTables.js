// Client sync 1: which local tables sync, under which wire name, and which of their fields never
// leave the phone. Pure data, no database (the wire format, the outbox and the field clocks all read it).
// Contract: tests/fixtures/contract/README.md (a copy of the backend repo's contract/ folder).

// Events (immutable): local table -> wire `type`. A transaction keeps its own `type` (sale, income…)
// inside the payload.
export const EVENT_TABLES = Object.freeze({
  transactions: "transaction",
  payments: "payment",
  reminders: "reminder",
  signatures: "signature",
  stockEvents: "stockEvent"
});

// Things (merged per field): local table -> wire `kind`.
export const THING_TABLES = Object.freeze({
  products: "product",
  customers: "customer",
  suppliers: "supplier",
  debts: "debt",
  shop: "shop",
  priceLevels: "priceLevel",
  itemPrices: "itemPrice"
});

export const SYNCED_TABLE_NAMES = Object.freeze([...Object.keys(EVENT_TABLES), ...Object.keys(THING_TABLES)]);

const TABLE_OF_TYPE = new Map(Object.entries(EVENT_TABLES).map(([table, type]) => [type, table]));
const TABLE_OF_KIND = new Map(Object.entries(THING_TABLES).map(([table, kind]) => [kind, table]));

// "event", "thing" or null (a table that never syncs).
export function syncKindOf(tableName) {
  if (Object.hasOwn(EVENT_TABLES, tableName)) return "event";
  if (Object.hasOwn(THING_TABLES, tableName)) return "thing";
  return null;
}

export function isSyncedTable(tableName) {
  return syncKindOf(tableName) !== null;
}

export function tableOfEventType(type) {
  return TABLE_OF_TYPE.get(type) ?? null;
}

export function tableOfThingKind(kind) {
  return TABLE_OF_KIND.get(kind) ?? null;
}

// Caches (target-data-model.md sections 5 and 14): worked out again on each phone, written only
// through writeCache, never sent and never taken from the server. debts.total_owed is the removed
// name of the balance (1H-1); a record from the server that still carries it loses it too.
export const CACHE_FIELDS = Object.freeze({
  customers: Object.freeze(["totalDebtPesewas"]),
  debts: Object.freeze([
    "amountPesewas", "status", "isInstallmentPlan", "installmentsRemaining", "totalInstallments",
    "installmentPaymentCarryPesewas", "nextDueDate", "total_owed"
  ]),
  products: Object.freeze(["onHandMilli"])
});

// Fields that stay on this phone (besides the caches):
// - fieldClock: the local per-field clock of a thing (sent as each change's `at`, never as a field);
// - syncStatus, synced: the old sync markers (nothing reads them; removed later);
// - nameLower: a search aid made from the name;
// - ghanaCardNumber: device-local on every record (target-data-model.md decision 3), also inside an
//   event's debt snapshots (src/sync/wire.js);
// - a signature's strokes (rules_global.customer_proof.sync: the drawing stays on this phone and in
//   backup files);
// - a price level's deletedAt: a level is archived, never deleted (README "Price levels"), so the null
//   every new thing is stamped with stays here;
// - a transaction's refused: only on a return or its undo that the server refused, for as long as the refusal
//   stands in syncRejected (src/db/refusedReturns.js). It is on the record so that every figure can leave it out.
export const LOCAL_EVERYWHERE = Object.freeze(["fieldClock", "syncStatus", "synced", "ghanaCardNumber"]);
export const LOCAL_ONLY_FIELDS = Object.freeze({
  customers: Object.freeze(["nameLower"]),
  suppliers: Object.freeze(["nameLower"]),
  reminders: Object.freeze(["nameLower"]),
  signatures: Object.freeze(["strokes"]),
  transactions: Object.freeze(["refused"]),
  priceLevels: Object.freeze(["deletedAt"])
});

// Envelope fields that travel at the top of a wire record, not inside it. soldBy: the shared phone's
// seller (README "Shared phone"), only on the records that carry one.
export const EVENT_ENVELOPE = Object.freeze(["id", "shopId", "deviceId", "actorId", "soldBy", "v", "createdAt", "reversalOf"]);
// A thing's createdAt and deletedAt are ordinary merged fields (inside `changes`); updatedAt is worked
// out by the server; v is a local schema version.
export const THING_ENVELOPE = Object.freeze(["id", "shopId", "deviceId", "actorId", "v", "updatedAt"]);
// An event is never edited, so a stored updatedAt or deletedAt on one is local only.
const EVENT_LOCAL = Object.freeze(["updatedAt", "deletedAt"]);

export function isCacheField(tableName, field) {
  return (CACHE_FIELDS[tableName] ?? []).includes(field);
}

export function isLocalOnlyField(tableName, field) {
  return LOCAL_EVERYWHERE.includes(field) || (LOCAL_ONLY_FIELDS[tableName] ?? []).includes(field);
}

// A field of an event that goes in the wire payload.
export function isEventPayloadField(tableName, field) {
  return !EVENT_ENVELOPE.includes(field) && !EVENT_LOCAL.includes(field) &&
    !isCacheField(tableName, field) && !isLocalOnlyField(tableName, field);
}

// A field of a thing that is merged per field: it is sent in `changes` and has a field clock.
export function isClockedField(tableName, field) {
  return syncKindOf(tableName) === "thing" && !THING_ENVELOPE.includes(field) &&
    !isCacheField(tableName, field) && !isLocalOnlyField(tableName, field);
}
