import { createId } from "../lib/ids.js";
import { db as defaultDb } from "./db.js";
import { getMeta } from "./meta.js";
import { assertMayWrite } from "./ownerOnly.js";
import { shopAccount } from "./shopAccounts.js";
import { getAuthState } from "../sync/auth.js";
import { EVENT_TABLES, THING_TABLES, isClockedField, syncKindOf } from "../sync/syncedTables.js";
import { signalLocalSave } from "../sync/saveSignal.js";
import { isSharedPhone } from "../sync/sellerList.js";
import { chosenSeller } from "../sync/sellingAs.js";
import { noteLocalSale } from "./saleSellers.js";

// Envelope fields (target-data-model.md section 2). Each one is filled only when it is missing
// (undefined or null); a value already on the record is never overwritten. Events: transactions,
// payments, reminders, signatures, stockEvents. Things: products, customers, suppliers, debts (the agreement; its balance and
// status are caches, see writeCache). Not stamped: draftSales, saveAttempts, settings, planPayments
// (server-owned), meta.
const RECORD_VERSION = 1;

// Data model 1C: a person is found by id only (target-data-model.md section 4, "Name is not an
// identity"). A debt, a payment, a reminder and every transaction about a person carry customerId;
// writing one without it throws. customerName and customer_name stay as display copies only.
const PERSON_TRANSACTION_TYPES = new Set([
  "manual_debt", "debt_adjustment", "credit_sale", "installment_sale", "installment_addon"
]);
// About a person only when they name a debt: a payment of it, or the undo of that payment. A reversal
// of a cash sale has no debt and no customer (the rule of needsSignedAmount in src/utils/consistency.js). A
// return too: it names one only when something comes off it.
const DEBT_TRANSACTION_TYPES = new Set(["income", "income_reversal", "return"]);

export function isAboutPerson(tableName, record) {
  if (["debts", "payments", "reminders", "signatures"].includes(tableName)) return true;
  if (tableName !== "transactions") return false;
  return PERSON_TRANSACTION_TYPES.has(record.type) ||
    record.paymentType === "credit" ||
    (DEBT_TRANSACTION_TYPES.has(record.type) && Boolean(record.debtId));
}

export function assertPersonLink(tableName, record) {
  if (!isAboutPerson(tableName, record)) return;
  if (typeof record.customerId !== "string" || !record.customerId) {
    throw new TypeError(`A ${tableName} record about a person needs a customerId.`);
  }
}

function isMissing(value) {
  return value === undefined || value === null;
}

function fill(record, field, value) {
  if (isMissing(record[field])) record[field] = typeof value === "function" ? value() : value;
}

// Exported (with changedFields, nextClock and newThingWithClock) only for src/db/envelopeBulk.js.
export function stampCommon(record, meta, now) {
  fill(record, "id", createId);
  fill(record, "shopId", meta.shopId);
  fill(record, "deviceId", meta.deviceId);
  fill(record, "createdAt", now);
  fill(record, "v", RECORD_VERSION);
}

// Who a new record is by: the signed-in user; signed out, the user who last signed in to this shop;
// never signed in, the local owner (whose id becomes the user id at sign-up). meta: the shop's local identity record.
export function actorIdNow(meta) {
  const auth = getAuthState();
  if (auth.state === "signedIn" && auth.userId) return auth.userId;
  return shopAccount(meta.shopId)?.userId ?? meta.localOwnerActorId;
}

// The actorId a record made now would get: the signed-in person of this phone (24 "Mine").
export async function currentActorId(database = defaultDb) {
  return actorIdNow(await getMeta(database));
}

// An event: id, shopId, deviceId, actorId (actorIdNow), createdAt, v. Fills the record in place and
// returns it.
export async function stampEvent(record, database = defaultDb, now = Date.now()) {
  const meta = await getMeta(database);
  stampCommon(record, meta, now);
  fill(record, "actorId", () => actorIdNow(meta));
  return record;
}

// Before a push: an event still waiting in the outbox under another id is given to the signed-in user,
// because the server takes only that user's records. Returns the record to send. Only an event made
// here (this device, or this shop's local owner before sign-up) is changed: one restored from a backup
// that another person made on another phone may already be on the server, so it stays as it is.
// A resend row (requeueAll) is never claimed: the record was sent before under its own actorId, and a
// salesperson's sale made on this device stays the salesperson's.
export async function claimUnsentEvent(table, record, actorId, opId) {
  assertMayWrite(table.db);
  const meta = await getMeta(table.db);
  if (!actorId || record.actorId === actorId || record.shopId !== meta.shopId) return record;
  if (record.deviceId !== meta.deviceId && record.actorId !== meta.localOwnerActorId) return record;
  return inWriteTransaction(table, async () => {
    const row = await table.db.outbox.get(opId);
    if (!row || row.resend) return record;
    await table.update(record.id, { actorId });
    return { ...record, actorId };
  });
}

// A salesperson re-added after a server reset (src/sync/auth.js, saveSignIn): their events that never
// reached the server (waiting in the outbox, or refused and kept in syncRejected) get the new user id as
// actorId and soldBy where they named one of the old ids. Records the server already has are never
// changed, and nothing is queued: the outbox rows are already there, and a refused record waits for Try
// again. One transaction; running it again changes nothing. Returns how many records changed.
export async function adoptUnsentEvents(database, oldIds, newId) {
  assertMayWrite(database);
  const old = new Set(oldIds.filter(Boolean));
  if (!old.size || !newId) return 0;
  const tables = Object.keys(EVENT_TABLES).filter((name) => database[name]);
  return database.transaction("rw", [...tables.map((name) => database[name]), database.outbox, database.syncRejected], async () => {
    const rows = [
      ...(await database.outbox.toArray()).filter((row) => row.kind === "event"),
      ...(await database.syncRejected.toArray())
    ].filter((row) => !row.resend && tables.includes(row.table));
    let changed = 0;
    for (const recordId of new Set(rows.map((row) => `${row.table}\u0000${row.recordId}`))) {
      const [tableName, id] = recordId.split("\u0000");
      const record = await database[tableName].get(id);
      if (!record) continue;
      const changes = {};
      if (old.has(record.actorId)) changes.actorId = newId;
      if (old.has(record.soldBy)) changes.soldBy = newId;
      if (!Object.keys(changes).length) continue;
      await database[tableName].update(id, changes);
      changed += 1;
    }
    return changed;
  });
}

// A new thing: id, shopId, deviceId, createdAt, v, updatedAt (createdAt when missing), deletedAt null.
export async function stampThing(record, database = defaultDb, now = Date.now()) {
  const meta = await getMeta(database);
  stampCommon(record, meta, now);
  fill(record, "updatedAt", record.createdAt);
  if (record.deletedAt === undefined) record.deletedAt = null;
  return record;
}

// Data model 1H-1: a thing is removed by a tombstone (deletedAt, epoch ms), never by a physical
// delete; it keeps its id and history. Every list and lookup leaves a removed thing out with this.
export function isDeleted(record) {
  return record?.deletedAt !== undefined && record?.deletedAt !== null;
}

// The changes of an update to a thing: updatedAt is the time of this change (a value the caller
// already set is kept). Nothing else in the envelope changes.
export function touchThing(changes, now = Date.now()) {
  fill(changes, "updatedAt", now);
  return changes;
}

// Client sync 1: the central writer. Every write to a synced table (src/sync/syncedTables.js) goes
// through the helpers below, and each one queues an outbox row in the same transaction as the record:
// an event once when it is added; a thing once per write that really changes a merged field (the row
// names those fields). Not queued: cache-only writes (writeCache) and records that came from the
// server (writePulledRecords). tests/outboxWritePaths.test.js scans the source for any other write.
function inWriteTransaction(table, work) {
  const database = table.db;
  return database.transaction("rw", table, database.outbox, work);
}

async function enqueue(table, recordId, kind, fields, now = Date.now()) {
  const row = { opId: createId(), table: table.name, recordId, kind, createdAt: now, tries: 0, lastError: "" };
  if (kind === "thing") row.fields = fields;
  await table.db.outbox.add(row);
  signalLocalSave({ shopId: table.db.shopId, createdAt: now, table: table.name });
}

function sameValue(left, right) {
  if (left === right) return true;
  if (isMissing(left) && isMissing(right)) return true;
  return JSON.stringify(left) === JSON.stringify(right);
}

// The merged fields whose value differs between `before` and `after`; for a new thing (no `before`),
// every merged field it has (deletedAt: null included). `fields` limits the check to the keys being
// written (an update); a put checks both records.
export function changedFields(tableName, before, after,fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) {
  return [...fields].filter((field) => isClockedField(tableName, field) &&
    (before ? !sameValue(before[field], after[field]) : after[field] !== undefined));
}

// Client sync 1, step 3: the field clock of a thing, { field: { t, d } }: the time (epoch ms, the
// updatedAt of the write) and the device of the last real change of each merged field. Stored on the
// record (so it is in every backup), never sent as a field: the push sends each changed field with
// its own time as the change's `at`. A cache field or a local-only field has no clock, and a write
// that does not change a value leaves its clock alone.
export function nextClock(clock, fields, t, d) {
  const next = { ...(clock ?? {}) };
  for (const field of fields) next[field] = { t, d };
  return next;
}

async function deviceIdOf(table) {
  return (await getMeta(table.db)).deviceId;
}

export function newThingWithClock(table, record, deviceId) {
  const fields = changedFields(table.name, undefined, record);
  record.fieldClock = nextClock(record.fieldClock, fields, record.updatedAt, deviceId);
  return fields;
}

// Not sent (79) Try again: a record the server refused left the outbox (it is in syncRejected), so it
// is queued once more with the SAME id, unchanged (an event as it is; a thing with every merged field
// it has). Its refusal stays until the push hears back: accepted clears it, refused again replaces it
// with the new reason, no answer leaves it as it was (the server keeps a repeated id once, so sending
// it again is harmless). Returns false when the record is gone.
export async function requeueRejected(database, rejected) {
  assertMayWrite(database);
  const kind = syncKindOf(rejected?.table);
  if (!kind) return false;
  const table = database.table(rejected.table);
  return database.transaction("rw", table, database.outbox, async () => {
    const record = await table.get(rejected.recordId);
    if (!record) return false;
    const fields = kind === "thing" ? Object.keys(record).filter((field) => isClockedField(table.name, field)) : undefined;
    await enqueue(table, rejected.recordId, kind, fields);
    return true;
  });
}

// A4-2 resend: after the server lost the shop, every record of every synced table that has no outbox
// row yet is queued once more with the SAME id: an event as it is, a thing with every merged field it
// has (the requeueRejected rule). The records themselves are not changed. Rows carry resend: true, so
// claimUnsentEvent leaves their actorId alone and the push sends them on their own, as a restore
// (src/sync/push.js). About 500 records per transaction. A second run queues nothing twice (a
// record with a row is skipped). Returns the number of rows queued.
export const REQUEUE_CHUNK = 500;

export async function requeueAll(database = defaultDb, now = Date.now()) {
  assertMayWrite(database);
  let queued = 0;
  for (const tableName of [...Object.keys(EVENT_TABLES), ...Object.keys(THING_TABLES)]) {
    const kind = syncKindOf(tableName);
    const table = database.table(tableName);
    const ids = await table.toCollection().primaryKeys();
    for (let start = 0; start < ids.length; start += REQUEUE_CHUNK) {
      const chunk = ids.slice(start, start + REQUEUE_CHUNK);
      queued += await database.transaction("rw", table, database.outbox, async () => {
        const waiting = new Set((await database.outbox.where("recordId").anyOf(chunk).toArray())
          .filter((row) => row.table === tableName).map((row) => row.recordId));
        const rows = [];
        for (const record of await table.bulkGet(chunk)) {
          if (!record || waiting.has(record.id)) continue;
          const row = { opId: createId(), table: tableName, recordId: record.id, kind, createdAt: now, tries: 0, lastError: "", resend: true };
          if (kind === "thing") row.fields = Object.keys(record).filter((field) => isClockedField(tableName, field));
          rows.push(row);
        }
        await database.outbox.bulkAdd(rows);
        return rows.length;
      });
    }
  }
  if (queued) signalLocalSave({ shopId: database.shopId, createdAt: now });
  return queued;
}

// Shared phone (contract shared-phone.json, soldBy.allowedOn): the records that may carry soldBy.
const SOLD_BY_TRANSACTIONS = new Set(["sale", "installment_sale", "installment_addon", "income", "return", "return_undo"]);
export function soldByAllowed(tableName, record) {
  return tableName === "payments" || (tableName === "transactions" && SOLD_BY_TRANSACTIONS.has(record?.type));
}

// The person chosen on 87 + 88 in this shop, on a shared phone only; null on any other phone or when
// nobody is chosen.
async function sharedPhoneSeller(database) {
  const { shopId } = await getMeta(database);
  return isSharedPhone(shopId) ? chosenSeller(shopId) : null;
}

// can() follows the signed-in account, so on a shared phone it says nothing about the person chosen
// there. True when somebody other than that account is chosen (rules_global.undo_cash_sale point 9).
export async function isOtherSellerChosen(database = defaultDb) {
  const seller = await sharedPhoneSeller(database);
  return Boolean(seller) && seller.userId !== await currentActorId(database);
}

// soldBy, next to actorId (which stays the signed-in account): the person chosen on 87 + 88, on a
// shared phone only and only on the kinds above. A phone that is not shared never adds it.
async function stampSoldBy(table, record) {
  if (!isMissing(record.soldBy) || !soldByAllowed(table.name, record)) return;
  const seller = await sharedPhoneSeller(table.db);
  if (seller) record.soldBy = seller.userId;
}

// Write helpers: the same call as table.add / bulkAdd / update, with the envelope filled.
export async function addEvent(table, record) {
  assertMayWrite(table.db);
  assertPersonLink(table.name, record);
  await stampEvent(record, table.db);
  await stampSoldBy(table, record);
  const result = await inWriteTransaction(table, async () => {
    const added = await table.add(record);
    await enqueue(table, record.id, "event");
    return added;
  });
  // Wiring 24 SELLER TAG: who sold, for "more than one seller" (src/db/saleSellers.js).
  if (table.name === "transactions") noteLocalSale(table.db, record);
  return result;
}

export async function addThing(table, record) {
  assertMayWrite(table.db);
  assertPersonLink(table.name, record);
  await stampThing(record, table.db);
  const fields = newThingWithClock(table, record, await deviceIdOf(table));
  return inWriteTransaction(table, async () => {
    const result = await table.add(record);
    await enqueue(table, record.id, "thing", fields);
    return result;
  });
}

export async function bulkAddThings(table, records) {
  assertMayWrite(table.db);
  for (const record of records) await stampThing(record, table.db);
  const deviceId = await deviceIdOf(table);
  const fields = records.map((record) => newThingWithClock(table, record, deviceId));
  return inWriteTransaction(table, async () => {
    const result = await table.bulkAdd(records);
    for (const [index, record] of records.entries()) await enqueue(table, record.id, "thing", fields[index]);
    return result;
  });
}

export async function updateThing(table, id, changes) {
  assertMayWrite(table.db);
  touchThing(changes);
  const deviceId = await deviceIdOf(table);
  return inWriteTransaction(table, async () => {
    const current = await table.get(id);
    if (!current) return table.update(id, changes);
    const fields = changedFields(table.name, current, changes, new Set(Object.keys(changes)));
    if (fields.length) changes.fieldClock = nextClock(current.fieldClock, fields, changes.updatedAt, deviceId);
    const result = await table.update(id, changes);
    if (fields.length) await enqueue(table, id, "thing", fields);
    return result;
  });
}

// A whole thing written (table.put): a new one, or a saved one written back after a real edit.
// updatedAt is the time of this change (a value the caller set is kept), the rest of the envelope
// stays as given. The clock is the saved one, moved on for the fields that changed.
export async function putThing(table, record) {
  assertMayWrite(table.db);
  assertPersonLink(table.name, record);
  touchThing(record);
  const deviceId = await deviceIdOf(table);
  return inWriteTransaction(table, async () => {
    const current = await table.get(record.id);
    const fields = changedFields(table.name, current, record);
    record.fieldClock = nextClock(current?.fieldClock ?? record.fieldClock, fields, record.updatedAt, deviceId);
    const result = await table.put(record);
    if (fields.length) await enqueue(table, record.id, "thing", fields);
    return result;
  });
}

// Backup restore (src/utils/backup.js): records from a backup file, written as they are (envelope and
// field clock included). Each one is queued like a new record, because the file may hold records the
// server never received; a repeat is harmless (the server keeps events by id and merges things by
// clock, so an old restored value never beats a newer one). The records are kept exactly as in the
// file: a field without a clock (a file from before the clock) is sent with the record's updatedAt.
export function writeRestoredRecords(table, records, { add = false } = {}) {
  assertMayWrite(table.db);
  const kind = syncKindOf(table.name);
  const fields = records.map((record) => (kind === "thing" ? changedFields(table.name, undefined, record) : undefined));
  return inWriteTransaction(table, async () => {
    const result = add ? await table.bulkAdd(records) : await table.bulkPut(records);
    for (const [index, record] of records.entries()) await enqueue(table, record.id, kind, fields[index]);
    return result;
  });
}

// Records that came from the server (pull, client sync 2): written without an outbox row, so a pulled
// record is never sent back (no echo).
export function writePulledRecords(table, records) {
  return table.bulkPut(records);
}

// Cache-only write (target-data-model.md section 5): a value worked out again from other records,
// never an edit by the owner. Used for customers.totalDebtPesewas, for a debt's balance, status
// and plan progress after a payment, an undo or a restore, and for products.onHandMilli (stock.js). It never changes updatedAt (nor any other
// envelope field), so a recompute never looks like a newer edit under last write wins.
const ENVELOPE_FIELDS = ["id", "shopId", "deviceId", "actorId", "createdAt", "v", "updatedAt", "deletedAt", "fieldClock"];

export function writeCache(table, id, changes) {
  const touched = ENVELOPE_FIELDS.filter((field) => field in changes);
  if (touched.length) throw new TypeError(`A cache-only write cannot change ${touched.join(", ")}.`);
  return table.update(id, changes);
}
