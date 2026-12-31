// Client sync 2, step 1: pull and apply (GET /v1/sync/pull, tests/fixtures/contract/README.md).
// Each page is applied in one transaction, written as "remote" (writePulledRecords: no outbox row, so
// nothing pulled is sent back), and the pull cursor from that reply is stored in the same
// transaction. Events are added when new (identical: ignored; different content: logged and kept in
// syncRejected as a conflict, the local one stays). Things merge per field by their clocks; deletedAt
// is a field like any other. Then the caches of every customer and debt the page touched are worked out
// again, and the on-hand of every item when the page brought something that changes stock
// (recomputeDebtCache, recomputeOnHand: writeCache only).
import { currentShopDatabase } from "../db/db.js";
import { writePulledRecords } from "../db/envelope.js";
import { recomputeDebtCache } from "../db/debtCache.js";
import { getMeta } from "../db/meta.js";
import { recomputeOnHand } from "../db/onHand.js";
import { rememberSaleSellers, sellerOfRecord } from "../db/saleSellers.js";
import { callServer, readSyncState, saveSyncState } from "./push.js";
import { STOCK_SALE_TYPES } from "../utils/derivedStock.js";
import { isReturnRecord, RETURN_UNDO } from "../utils/returnsCounted.js";
import { EVENT_TABLES, THING_TABLES, tableOfEventType, tableOfThingKind } from "./syncedTables.js";
import { canonicalJson, eventFromWire, pulledThingFromWire, sameEventContent } from "./wire.js";

export const PULL_LIMIT = 500;
// Bound work per trigger even when a server keeps advancing its cursor and saying hasMore.
const MAX_PAGES = 200;

const NAME_AIDS = new Set(["customers", "suppliers"]);

// The clock of a stored field: its entry, or (no entry yet) the record's own time and device.
function heldClock(record, field) {
  const entry = record.fieldClock?.[field];
  return { t: entry?.t ?? record.updatedAt ?? record.createdAt ?? 0, d: entry?.d ?? record.deviceId ?? "" };
}

// true when (t, d, value) beats the held one: later time, then larger device id, then (an exact tie)
// the larger JSON text, as on the server.
function beats(incoming, held) {
  if (incoming.t !== held.t) return incoming.t > held.t;
  if (incoming.d !== held.d) return incoming.d > held.d;
  return canonicalJson(incoming.value) > canonicalJson(held.value);
}

// The stored thing after a pulled one is merged in, field by field, or null when nothing changes.
// Pure: no database. `pulled` is pulledThingFromWire's record.
export function mergePulledThing(tableName, local, pulled) {
  if (!local) return pulled;
  const next = { ...local };
  const clock = { ...(local.fieldClock ?? {}) };
  let changed = false;
  for (const [field, entry] of Object.entries(pulled.fieldClock)) {
    const incoming = { ...entry, value: pulled[field] };
    const held = { ...heldClock(local, field), value: local[field] };
    if (held.t === incoming.t && held.d === incoming.d && canonicalJson(held.value) === canonicalJson(incoming.value)) continue;
    if (!beats(incoming, held)) continue;
    next[field] = pulled[field];
    clock[field] = { t: entry.t, d: entry.d };
    changed = true;
  }
  if (!changed) return null;
  next.fieldClock = clock;
  next.updatedAt = Math.max(local.updatedAt ?? 0, ...Object.values(clock).map((entry) => entry.t ?? 0));
  if (NAME_AIDS.has(tableName) && typeof next.name === "string") next.nameLower = next.name.trim().toLowerCase();
  return next;
}

// Noted once: a pull that brings the same record again (from cursor 0) adds no second card.
async function rejectAsConflict(database, table, recordId, at, detail) {
  const noted = await database.syncRejected.where("recordId").equals(recordId)
    .filter((entry) => entry.table === table && entry.reason === "conflict").count();
  if (noted) return;
  console.warn(`Sync: the server's ${table} ${recordId} differs from the one on this phone (${detail}); the phone’s copy is kept.`);
  await database.syncRejected.add({ recordId, table, reason: "conflict", at });
}

// The transactions that change what is on hand: a sale, the undo of one, a return or its undo. An expense, a
// payment or any other transaction never does (rules_global.stock_saves_one_pass point 2), so it costs no
// recount, which reads every sale.
function changesStock(transaction) {
  return STOCK_SALE_TYPES.includes(transaction.type) || transaction.type === "income_reversal" || isReturnRecord(transaction);
}

// What a page touched, for the cache recompute.
function newTouched() {
  return { customerIds: new Set(), debtIds: new Set(), stock: false, sellers: new Set() };
}

async function applyEvent(database, wire, touched, at) {
  const table = tableOfEventType(wire.type);
  if (!table) return false; // attentionAck and types this app does not store yet.
  const stored = await database.table(table).get(wire.id);
  if (stored) {
    if (!sameEventContent(table, stored, wire)) await rejectAsConflict(database, table, wire.id, at, "different content");
    return false;
  }
  const { record } = eventFromWire(wire);
  if (table === "signatures") {
    // One signature per credit or debt: a second one from another phone is kept out, not merged.
    const other = await database.signatures.where("[targetType+targetId]").equals([record.targetType, record.targetId]).first();
    if (other) {
      await rejectAsConflict(database, table, wire.id, at, "this credit is already signed");
      return false;
    }
  }
  await writePulledRecords(database.table(table), [record]);
  if (typeof record.customerId === "string" && record.customerId) touched.customerIds.add(record.customerId);
  if (typeof record.debtId === "string" && record.debtId) touched.debtIds.add(record.debtId);
  if (table === "stockEvents" || (table === "transactions" && changesStock(record))) touched.stock = true;
  if (record.type === RETURN_UNDO) {
    // An undo names no person: the return it undoes does (when it is here; else its own arrival touches them).
    const returned = await database.transactions.get(record.returnId ?? "");
    if (returned?.customerId) touched.customerIds.add(returned.customerId);
  }
  if (table === "transactions") {
    const seller = sellerOfRecord(record);
    if (seller) touched.sellers.add(seller);
  }
  return true;
}

async function applyThing(database, wire, touched) {
  const table = tableOfThingKind(wire.kind);
  if (!table) return false;
  const { record: pulled } = pulledThingFromWire(wire);
  const local = await database.table(table).get(wire.id);
  const next = mergePulledThing(table, local, pulled);
  if (!next) return false;
  await writePulledRecords(database.table(table), [next]);
  if (table === "customers") touched.customerIds.add(next.id);
  if (table === "debts") {
    touched.debtIds.add(next.id);
    if (next.customerId) touched.customerIds.add(next.customerId);
  }
  // A new item (its sales and stock events may be here already) or one whose counting was switched. A new
  // name or price changes nothing on hand.
  if (table === "products" && (!local || local.trackStock !== next.trackStock)) touched.stock = true;
  return true;
}

// Caches of what the page touched. A customer whose record has not arrived yet (a later page) is
// skipped: their record's arrival touches them again.
async function recomputeTouched(database, touched) {
  for (const debtId of touched.debtIds) {
    const debt = await database.debts.get(debtId);
    if (debt?.customerId) touched.customerIds.add(debt.customerId);
  }
  for (const customerId of touched.customerIds) {
    if (!(await database.customers.get(customerId))) continue;
    try {
      await recomputeDebtCache(customerId, database);
    } catch (error) {
      console.warn(`Sync: the balance of customer ${customerId} could not be worked out.`, error);
    }
  }
  if (touched.stock) await recomputeOnHand(null, database);
}

const PAGE_TABLES = [...Object.keys(EVENT_TABLES), ...Object.keys(THING_TABLES), "syncRejected", "syncState", "outbox"];

// One page applied in one transaction, its cursor stored with it. Returns the number of records
// that changed something here.
export async function applyPullPage(database, page, now = Date.now()) {
  if (!page || !Array.isArray(page.events) || !Array.isArray(page.things) || !Number.isSafeInteger(page.cursor)) {
    throw new Error("The server's pull reply has no events, things or cursor.");
  }
  return database.transaction("rw", PAGE_TABLES, async () => {
    const touched = newTouched();
    let applied = 0;
    for (const wire of page.events) if (await applyEvent(database, wire, touched, now)) applied += 1;
    for (const wire of page.things) if (await applyThing(database, wire, touched)) applied += 1;
    await recomputeTouched(database, touched);
    await rememberSaleSellers(database, touched.sellers);
    const state = await readSyncState(database);
    // Only a pull reply moves the pull cursor, and never backwards.
    await saveSyncState(database, {
      cursor: Math.max(state.cursor ?? 0, page.cursor),
      serverEpoch: page.serverEpoch ?? state.serverEpoch,
      pullPending: page.hasMore === true && page.cursor > (state.cursor ?? 0)
    });
    return applied;
  });
}

// Pulls until the server has nothing more. `fetchPage({ shopId, since, limit }, { signal, timeoutMs })`
// is the transport (GET /v1/sync/pull). Returns { pages, received, applied, cursor, error? }; a
// failure keeps every page already applied and its cursor.
export async function pullOnce(shopId, { fetchPage, database = currentShopDatabase(), now = () => Date.now() } = {}) {
  if (typeof fetchPage !== "function") throw new TypeError("pullOnce needs a fetchPage function.");
  const meta = await getMeta(database);
  if (meta.shopId !== shopId) throw new TypeError("This shop is not the one open on this phone.");
  const state = await readSyncState(database);
  let epoch = state.serverEpoch;
  const result = { pages: 0, received: 0, applied: 0, cursor: state.cursor ?? 0 };
  await saveSyncState(database, { status: "pulling" });
  try {
    for (let requests = 0, more = true; more && requests < MAX_PAGES; requests++) {
      const page = await callServer(fetchPage, { shopId, since: result.cursor, limit: PULL_LIMIT });
      const changed = epoch != null && page.serverEpoch != null && epoch !== page.serverEpoch;
      epoch = page.serverEpoch ?? epoch;
      if (changed || (Number.isSafeInteger(page.latestSeq) && page.latestSeq < result.cursor)) {
        await saveSyncState(database, { cursor: 0, serverEpoch: epoch, pullPending: true });
        result.cursor = 0;
        continue;
      }
      result.applied += await applyPullPage(database, page, now());
      result.pages += 1;
      result.received += page.events.length + page.things.length;
      const moved = page.cursor > result.cursor;
      result.cursor = Math.max(result.cursor, page.cursor);
      more = page.hasMore === true && moved;
    }
  } catch (error) {
    await saveSyncState(database, { status: "error", lastError: String(error?.message ?? error) });
    return { ...result, error };
  }
  await saveSyncState(database, { status: "idle", lastError: "", lastPullAt: now() });
  return result;
}
