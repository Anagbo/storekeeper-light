// Client sync 1, step 4: the push wire format (tests/fixtures/contract/README.md). Pure functions, no
// database. Names stay as the app stores them (items_json stays a string), times are epoch ms, and
// caches and local-only fields never leave the phone (src/sync/syncedTables.js).
import {
  EVENT_TABLES, THING_TABLES, isCacheField, isClockedField, isEventPayloadField, syncKindOf, tableOfEventType, tableOfThingKind
} from "./syncedTables.js";

const NAME_AIDS = new Set(["customers", "suppliers"]);

// The Ghana Card number never leaves the phone, also not inside an event's nested objects (a credit
// event's debtBefore and debtAfter snapshots).
function withoutCardNumber(value) {
  if (Array.isArray(value)) return value.map(withoutCardNumber);
  if (!value || typeof value !== "object") return value;
  const copy = {};
  for (const [field, inner] of Object.entries(value)) {
    if (field !== "ghanaCardNumber") copy[field] = withoutCardNumber(inner);
  }
  return copy;
}

function lowerName(name) {
  return typeof name === "string" ? name.trim().toLowerCase() : "";
}

// --- Events ---

// A stored event -> { id, shopId, deviceId, actorId, type, v, createdAt, reversalOf, payload }.
export function eventToWire(tableName, record) {
  const type = EVENT_TABLES[tableName];
  if (!type) throw new TypeError(`${tableName} is not an event table.`);
  const payload = {};
  for (const [field, value] of Object.entries(record)) {
    if (value !== undefined && isEventPayloadField(tableName, field)) payload[field] = withoutCardNumber(value);
  }
  return {
    id: record.id,
    shopId: record.shopId,
    deviceId: record.deviceId,
    actorId: record.actorId,
    type,
    v: record.v ?? 1,
    createdAt: record.createdAt,
    reversalOf: record.reversalOf ?? null,
    payload
  };
}

// A wire event -> { table, record }: the payload flattened back onto the envelope.
export function eventFromWire(wire) {
  const table = tableOfEventType(wire.type);
  if (!table) throw new TypeError(`Unknown event type ${wire.type}.`);
  const record = {};
  for (const [field, value] of Object.entries(wire.payload ?? {})) {
    if (isEventPayloadField(table, field)) record[field] = value;
  }
  Object.assign(record, {
    id: wire.id, shopId: wire.shopId, deviceId: wire.deviceId, actorId: wire.actorId, v: wire.v, createdAt: wire.createdAt
  });
  if (wire.reversalOf !== null && wire.reversalOf !== undefined) record.reversalOf = wire.reversalOf;
  if (table === "reminders" && typeof record.customerName === "string") record.nameLower = lowerName(record.customerName);
  return { table, record };
}

// --- Things ---

// The time a field was last changed here: its clock, or (a record from before the clock, e.g. an old
// backup) the record's updatedAt.
function clockOf(record, field) {
  const entry = record.fieldClock?.[field];
  return {
    t: entry?.t ?? record.updatedAt ?? record.createdAt,
    d: entry?.d ?? record.deviceId
  };
}

// A stored thing -> its wire changes [{ id, shopId, kind, deviceId, at, changes }]. `fields` names
// the fields to send (an outbox row's fields); by default every merged field the record has. Fields
// are grouped by their clock, so each one travels with its own time: a field edited at 10:00 never
// claims 10:05 because another field changed then.
export function thingToWire(tableName, record, fields = null) {
  const kind = THING_TABLES[tableName];
  if (!kind) throw new TypeError(`${tableName} is not a thing table.`);
  const names = (fields ?? Object.keys(record)).filter((field) =>
    isClockedField(tableName, field) && (fields !== null || record[field] !== undefined));
  const groups = new Map();
  for (const field of [...new Set(names)]) {
    const { t, d } = clockOf(record, field);
    const key = `${t}|${d}`;
    if (!groups.has(key)) groups.set(key, { id: record.id, shopId: record.shopId, kind, deviceId: d, at: t, changes: {} });
    groups.get(key).changes[field] = record[field] === undefined ? null : record[field];
  }
  return [...groups.values()].sort((left, right) => left.at - right.at);
}

// A wire change -> { table, record }: the changed fields (caches dropped: they are never taken from
// the server), with a clock entry for each one at the change's time.
export function thingFromWire(change) {
  const table = tableOfThingKind(change.kind);
  if (!table) throw new TypeError(`Unknown thing kind ${change.kind}.`);
  const record = { id: change.id, shopId: change.shopId, deviceId: change.deviceId };
  const fieldClock = {};
  for (const [field, value] of Object.entries(change.changes ?? {})) {
    if (isCacheField(table, field) || !isClockedField(table, field)) continue;
    record[field] = value;
    fieldClock[field] = { t: change.at, d: change.deviceId };
  }
  record.updatedAt = change.at;
  record.fieldClock = fieldClock;
  if (NAME_AIDS.has(table) && typeof record.name === "string") record.nameLower = lowerName(record.name);
  return { table, record };
}

// --- Either kind ---

// A stored record of a synced table -> the wire records for it (one for an event, one per clock
// group for a thing).
export function toWire(tableName, record, fields = null) {
  const kind = syncKindOf(tableName);
  if (kind === "event") return [eventToWire(tableName, record)];
  if (kind === "thing") return thingToWire(tableName, record, fields);
  throw new TypeError(`${tableName} does not sync.`);
}

// A wire event (has `type`) or thing change (has `kind`) -> { table, record }.
export function fromWire(wire) {
  return "kind" in wire && !("type" in wire) ? thingFromWire(wire) : eventFromWire(wire);
}
