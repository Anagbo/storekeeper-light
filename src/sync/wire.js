// Client sync 1, step 4: the push wire format (tests/fixtures/contract/README.md). Pure functions, no
// database. Names stay as the app stores them (items_json stays a string), times are epoch ms, and
// caches and local-only fields never leave the phone (src/sync/syncedTables.js).
import {
  EVENT_TABLES, THING_TABLES, isCacheField, isClockedField, isEventPayloadField, syncKindOf, tableOfEventType, tableOfThingKind
} from "./syncedTables.js";

const NAME_AIDS = new Set(["customers", "suppliers"]);
const PULLED_TEXT_FIELDS = {
  customers: ["name", "phone"],
  products: ["name", "category", "unit"],
  suppliers: ["name", "phone"],
  debts: ["customerName", "phone", "note"],
  shop: ["name", "momoReceivingNumber", "paystackPayoutNumber", "address", "phone"],
  transactions: ["customer_name", "customer_phone", "customerName", "customerPhone", "note", "category", "expenseCategory", "reasonNote", "items_json"],
  payments: ["customer_name", "customerName", "note"],
  reminders: ["customerName"],
  stockEvents: ["note"]
};
const SALE_LINE_TEXT_FIELDS = ["name", "subtitle", "unit"];

function pulledSaleItems(json) {
  let lines;
  try {
    lines = JSON.parse(json);
  } catch {
    return json;
  }
  if (!Array.isArray(lines)) return json;
  let changed = false;
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    for (const field of SALE_LINE_TEXT_FIELDS) {
      if (Object.hasOwn(line, field) && typeof line[field] !== "string") {
        line[field] = "";
        changed = true;
      }
    }
  }
  return changed ? JSON.stringify(lines) : json;
}

function pulledField(table, field, value) {
  // The base level's name is null (the app shows its own word), so it is not made "".
  if (table === "priceLevels" && field === "name") return typeof value === "string" ? value : null;
  if (!PULLED_TEXT_FIELDS[table]?.includes(field)) return value;
  if (typeof value !== "string") return "";
  return field === "items_json" ? pulledSaleItems(value) : value;
}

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

// A stored event -> { id, shopId, deviceId, actorId, soldBy (only when the record has one), type, v,
// createdAt, reversalOf, payload }.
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
    ...(typeof record.soldBy === "string" && record.soldBy && { soldBy: record.soldBy }),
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
    if (isEventPayloadField(table, field)) record[field] = pulledField(table, field, value);
  }
  Object.assign(record, {
    id: wire.id, shopId: wire.shopId, deviceId: wire.deviceId, actorId: wire.actorId, v: wire.v, createdAt: wire.createdAt
  });
  if (wire.reversalOf !== null && wire.reversalOf !== undefined) record.reversalOf = wire.reversalOf;
  // Pull returns soldBy on every event, null when absent: kept only when there is one.
  if (typeof wire.soldBy === "string" && wire.soldBy) record.soldBy = wire.soldBy;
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

// A thing as a pull returns it ({ id, shopId, kind, data, fieldClock, updatedAt, deletedAt, seq }) ->
// { table, record }: the record with its merged fields, deletedAt, and the server's clock for each of
// them (a field without a clock entry gets the thing's updatedAt). Caches and local-only fields are
// dropped. deviceId is the one that made the record (createdAt's clock), when known.
export function pulledThingFromWire(thing) {
  const table = tableOfThingKind(thing.kind);
  if (!table) throw new TypeError(`Unknown thing kind ${thing.kind}.`);
  const values = { ...(thing.data ?? {}) };
  if ("deletedAt" in thing) values.deletedAt = thing.deletedAt ?? null;
  const record = { id: thing.id, shopId: thing.shopId };
  const fieldClock = {};
  for (const [field, value] of Object.entries(values)) {
    if (!isClockedField(table, field)) continue;
    record[field] = pulledField(table, field, value);
    const entry = thing.fieldClock?.[field];
    fieldClock[field] = { t: entry?.t ?? thing.updatedAt, d: entry?.d ?? "" };
  }
  const creator = thing.fieldClock?.createdAt?.d;
  if (creator) record.deviceId = creator;
  record.v = 1;
  record.updatedAt = thing.updatedAt;
  record.fieldClock = fieldClock;
  if (NAME_AIDS.has(table) && typeof record.name === "string") record.nameLower = lowerName(record.name);
  return { table, record };
}

// A stable text of a JSON value (keys sorted): "identical content" and the merge's tie-break.
export function canonicalJson(value) {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// Owner-only data a salesperson's pull leaves out (README, Pull): used so a salesperson's own sale,
// returned without its cost, still counts as the same event.
const OWNER_ONLY_PAYLOAD = { stockEvent: ["unitCostPesewas"] };
function comparableEvent(table, wire) {
  const payload = Object.fromEntries(
    Object.entries(wire.payload ?? {}).map(([field, value]) => [field, pulledField(table, field, value)])
  );
  for (const field of OWNER_ONLY_PAYLOAD[wire.type] ?? []) delete payload[field];
  if (wire.type === "transaction" && typeof payload.items_json === "string") {
    try {
      const lines = JSON.parse(payload.items_json);
      if (Array.isArray(lines)) {
        // Parsed, so a server that writes the keys in another order still matches.
        payload.items_json = lines.map((line) => {
          if (!line || typeof line !== "object") return line;
          const { cost_at_sale_pesewas: _cost, ...rest } = line;
          return rest;
        });
      }
    } catch {
      // Not JSON: compared as it is.
    }
  }
  return { ...wire, payload };
}

// true when a pulled wire event holds the same content as the stored event (pull's seq and
// receivedAt are not content). Compare the stored text and ignore owner-only data when needed.
export function sameEventContent(tableName, stored, pulled) {
  const { seq: _seq, receivedAt: _received, ...incoming } = pulled;
  // A pulled soldBy of null is the same as none.
  if (incoming.soldBy === null || incoming.soldBy === undefined) delete incoming.soldBy;
  const local = eventToWire(tableName, stored);
  if (canonicalJson(local) === canonicalJson(incoming)) return true;
  return canonicalJson(comparableEvent(tableName, local)) === canonicalJson(comparableEvent(tableName, incoming));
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
