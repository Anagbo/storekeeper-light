import { createId } from "../lib/ids.js";
import { db as defaultDb } from "./db.js";
import { getMeta } from "./meta.js";

// Envelope fields (target-data-model.md section 2). Each one is filled only when it is missing
// (undefined or null); a value already on the record is never overwritten. Events: transactions,
// payments, reminders. Things: products, customers, suppliers. Not stamped: draftSales, saveAttempts,
// settings, planPayments (server-owned), meta, debts.
const RECORD_VERSION = 1;

function isMissing(value) {
  return value === undefined || value === null;
}

function fill(record, field, value) {
  if (isMissing(record[field])) record[field] = typeof value === "function" ? value() : value;
}

function stampCommon(record, meta, now) {
  fill(record, "id", createId);
  fill(record, "shopId", meta.shopId);
  fill(record, "deviceId", meta.deviceId);
  fill(record, "createdAt", now);
  fill(record, "v", RECORD_VERSION);
}

// An event: id, shopId, deviceId, actorId (the local owner now), createdAt, v. Fills the record in
// place and returns it.
export async function stampEvent(record, database = defaultDb, now = Date.now()) {
  const meta = await getMeta(database);
  stampCommon(record, meta, now);
  fill(record, "actorId", meta.localOwnerActorId);
  return record;
}

// A new thing: id, shopId, deviceId, createdAt, v, updatedAt (createdAt when missing), deletedAt null.
export async function stampThing(record, database = defaultDb, now = Date.now()) {
  const meta = await getMeta(database);
  stampCommon(record, meta, now);
  fill(record, "updatedAt", record.createdAt);
  if (record.deletedAt === undefined) record.deletedAt = null;
  return record;
}

// The changes of an update to a thing: updatedAt is the time of this change (a value the caller
// already set is kept). Nothing else in the envelope changes.
export function touchThing(changes, now = Date.now()) {
  fill(changes, "updatedAt", now);
  return changes;
}

// Write helpers: the same call as table.add / bulkAdd / update, with the envelope filled.
export async function addEvent(table, record) {
  return table.add(await stampEvent(record, table.db));
}

export async function addThing(table, record) {
  return table.add(await stampThing(record, table.db));
}

export async function bulkAddThings(table, records) {
  for (const record of records) await stampThing(record, table.db);
  return table.bulkAdd(records);
}

export function updateThing(table, id, changes) {
  return table.update(id, touchThing(changes));
}
