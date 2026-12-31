// Client sync 1, step 5: one push of the outbox to POST /v1/sync/push (tests/fixtures/contract/README.md).
// The transport is injected (`send`), so tests use a fake server and the real fetch comes with sign-in
// (client sync 2). Nothing here moves the pull cursor: the push reply's cursor is kept for information
// only, because moving the pull cursor to it would skip what other phones pushed in between.
import { createId } from "../lib/ids.js";
import { currentShopDatabase } from "../db/db.js";
import { claimUnsentEvent } from "../db/envelope.js";
import { getMeta } from "../db/meta.js";
import { markReturnRefused, RETURN_FIGURE_TABLES } from "../db/refusedReturns.js";
import { isParkedShop } from "../db/shops.js";
import { isReturnRecord } from "../utils/returnsCounted.js";
import { toWire } from "./wire.js";
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, FIRST_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "./syncPolicy.js";

export { BACKOFF_BASE_MS, BACKOFF_MAX_MS, FIRST_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS };

export const PUSH_MAX_RECORDS = 200;
export const PUSH_MAX_BYTES = 256 * 1024;
export const SYNC_STATE_KEY = "sync";

// Wait before the next try after `tries` failures in a row: 5 s, 10 s, 20 s … up to 15 minutes.
// `random` (0..1) spreads phones that failed together; 1 gives the full delay.
export function backoffDelayMs(tries, random = 1) {
  if (!Number.isSafeInteger(tries) || tries <= 0) return 0;
  const full = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(tries - 1, 30));
  return Math.round(full * (0.5 + random / 2));
}

let serverAwake = false;

// The timeout of the next request: long until the server answered once in this app session.
export function requestTimeoutMs() {
  return serverAwake ? REQUEST_TIMEOUT_MS : FIRST_REQUEST_TIMEOUT_MS;
}

// Tests only: as after a reload (the server may be asleep again).
export function resetServerAwake() {
  serverAwake = false;
}

export class SyncTimeoutError extends Error {
  constructor(ms) {
    super(`The server did not answer within ${Math.round(ms / 1000)} seconds.`);
    this.name = "SyncTimeoutError";
  }
}

function withTimeout(send, body, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SyncTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve().then(() => send(body, { signal: controller.signal, timeoutMs })), timeout])
    .finally(() => clearTimeout(timer));
}

// One request through an injected transport (push's send, pull's fetchPage) with the timeout of the
// moment; a reply marks the server awake, so later requests wait 30 seconds instead of 90.
export async function callServer(call, argument) {
  const reply = await withTimeout(call, argument, requestTimeoutMs());
  serverAwake = true;
  return reply;
}

const byteLength =(value) => new TextEncoder().encode(JSON.stringify(value)).length;

export async function readSyncState(database = currentShopDatabase()) {
  return (await database.syncState.get(SYNC_STATE_KEY)) ?? { key: SYNC_STATE_KEY, cursor: 0, lastPushAt: null, lastPullAt: null, status: "idle", lastError: "" };
}

export async function saveSyncState(database, changes) {
  const current = await readSyncState(database);
  await database.syncState.put({ ...current, ...changes, key: SYNC_STATE_KEY });
}

// The next batch: outbox rows in the order they were made, as wire records, up to 200 records and
// 256 KB (measured before gzip, so always within the server's limit). Rows of one thing are sent as
// one set of changes. A record that alone is too big, or that is gone, is set aside with its reason.
// A4-2: resend rows (requeueAll) never share a batch with normal rows. Normal rows go first; once
// none is left, a batch of resend rows only is sent as a restore (restore: true).
export async function buildBatch(database, shopId, deviceId, actorId) {
  const rows = await database.outbox.orderBy("pushPriority").limit(400).toArray();
  const restore = rows[0]?.resend === true;
  const events = [];
  const things = [];
  const included = [];
  const unsendable = [];
  const thingRows = new Map();
  let bytes = byteLength({ deviceId, batchId: createId(), shopId, events: [], things: [] });
  for (const row of rows) {
    if ((row.resend === true) !== restore) break;
    let record = await database.table(row.table).get(row.recordId);
    if (!record) {
      unsendable.push({ row, reason: "missing_record" });
      continue;
    }
    if (row.kind === "event" && !restore) record = await claimUnsentEvent(database.table(row.table), record, actorId, row.opId);
    let fields = null;
    if (row.kind === "thing") {
      const earlier = thingRows.get(row.recordId);
      fields = [...new Set([...(earlier?.fields ?? []), ...(row.fields ?? [])])];
      if (earlier) {
        // Already in this batch: send the union of the fields once.
        const before = things.filter((change) => change.id === row.recordId);
        const after = toWire(row.table, record, fields);
        const extraBytes = byteLength(after) - byteLength(before);
        if (things.length - before.length + after.length + events.length > PUSH_MAX_RECORDS || bytes + extraBytes > PUSH_MAX_BYTES) break;
        things.splice(0, things.length, ...things.filter((change) => change.id !== row.recordId), ...after);
        bytes += extraBytes;
        earlier.fields = fields;
        included.push(row);
        continue;
      }
    }
    const wire = toWire(row.table, record, fields);
    const size = byteLength(wire) + wire.length;
    if (size > PUSH_MAX_BYTES / 2) {
      unsendable.push({ row, reason: "too_large" });
      continue;
    }
    if (events.length + things.length + wire.length > PUSH_MAX_RECORDS || bytes + size > PUSH_MAX_BYTES) break;
    if (row.kind === "event") events.push(...wire);
    else {
      things.push(...wire);
      thingRows.set(row.recordId, { fields });
    }
    bytes += size;
    included.push(row);
  }
  return { events, things, included, unsendable, restore };
}

// Not sent (79): one card per refused record. Its earlier refusal (a Try again) is cleared when the
// server accepts the record, and replaced by the new reason when it refuses it again. A signature
// conflict (from the pull, "conflict") is not a refusal and stays until Got it.
async function clearRefusals(database, row) {
  await database.syncRejected.where("recordId").equals(row.recordId)
    .filter((entry) => entry.table === row.table && (entry.resend || entry.reason !== "conflict")).delete();
}

async function noteRefusal(database, row, reason, at) {
  await clearRefusals(database, row);
  await database.syncRejected.add({ recordId: row.recordId, table: row.table, reason, at, ...(row.resend ? { resend: true } : {}) });
}

async function setAside(database, entries, now) {
  for (const { row, reason } of entries) {
    await noteRefusal(database, row, reason, now);
    if (!row.resend) await database.outbox.delete(row.opId);
  }
}

// One push. Returns { sent, accepted, rejected, remaining, error? }. Accepted rows are removed;
// rejected ones are recorded in syncRejected with the server's reason. Ordinary refusals leave the
// outbox; restore refusals wait for a retry. On a failure every row sent keeps its place with tries + 1 and
// the error. Sending the same batch again is harmless: the server keeps events by id and merges things.
// actorId is the signed-in user's id: unsent events under another id are given it (claimUnsentEvent).
export async function pushOnce(shopId, { send, actorId = null, database = currentShopDatabase(), now = () => Date.now(), isParked = isParkedShop } = {}) {
  if (typeof send !== "function") throw new TypeError("pushOnce needs a send function.");
  const meta = await getMeta(database);
  if (meta.shopId !== shopId) throw new TypeError("This shop is not the one open on this phone.");
  // Wiring 74: a parked shop is never pushed, and its unsent events are never given an actor.
  if (await isParked(shopId)) return { sent: 0, accepted: 0, rejected: 0, remaining: await database.outbox.count(), skipped: "parked" };
  const { events, things, included, unsendable, restore } = await buildBatch(database, shopId, meta.deviceId, actorId);
  const unsendableRestore = unsendable.some(({ row }) => row.resend);
  if (unsendable.length) {
    await database.transaction("rw", database.outbox, database.syncRejected, () => setAside(database, unsendable, now()));
  }
  if (!included.length) {
    return { sent: 0, accepted: 0, rejected: unsendable.length, remaining: await database.outbox.count(), ...(unsendableRestore ? { restoreRefused: true } : {}) };
  }
  const body = { deviceId: meta.deviceId, batchId: createId(), shopId, events, things };
  // A restore push (contract "Restore push", owner only): records keep their own actorId.
  if (restore) body.restore = true;
  await saveSyncState(database, { status: "pushing" });
  let reply;
  try {
    reply = await callServer(send, body);
    if (!reply || !Array.isArray(reply.acceptedIds) || !Array.isArray(reply.rejected)) {
      throw new Error("The server reply has no acceptedIds or rejected list.");
    }
  } catch (error) {
    const message = String(error?.message ?? error);
    await database.transaction("rw", database.outbox, database.syncState, async () => {
      for (const row of included) {
        const current = await database.outbox.get(row.opId);
        if (current) await database.outbox.update(row.opId, { tries: (current.tries ?? 0) + 1, lastError: message });
      }
      await saveSyncState(database, { status: "error", lastError: message });
    });
    return { sent: included.length, accepted: 0, rejected: unsendable.length, remaining: await database.outbox.count(), error };
  }
  const accepted = new Set(reply.acceptedIds);
  const rejected = new Map(reply.rejected.map((entry) => [entry.id, String(entry.reason ?? "rejected")]));
  const at = now();
  let rejectedCount = unsendable.length;
  // Returns in this batch: one that is refused counts for nothing from now on, one that is taken counts (again).
  const returnIds = new Set(events.filter(({ payload }) => isReturnRecord(payload)).map(({ id }) => id));
  const figureTables = returnIds.size ? RETURN_FIGURE_TABLES.map((name) => database.table(name)) : [];
  await database.transaction("rw", [database.outbox, database.syncRejected, database.syncState, ...figureTables], async () => {
    const noted = new Set();
    for (const row of included) {
      if (rejected.has(row.recordId)) {
        if (!noted.has(row.recordId)) {
          noted.add(row.recordId);
          rejectedCount += 1;
          await noteRefusal(database, row, rejected.get(row.recordId), at);
        }
        if (!row.resend) await database.outbox.delete(row.opId);
      } else if (accepted.has(row.recordId)) {
        await clearRefusals(database, row);
        await database.outbox.delete(row.opId);
      } else {
        await database.outbox.update(row.opId, { tries: (row.tries ?? 0) + 1, lastError: "not_acknowledged" });
      }
    }
    for (const id of returnIds) if (rejected.has(id) || accepted.has(id)) await markReturnRefused(database, id, rejected.has(id));
    // The push cursor is information only; `cursor` (the pull cursor) is never set from it.
    const update = { status: "idle", lastError: "", lastPushAt: at, lastPushCursor: reply.cursor ?? null };
    if (restore && accepted.size > 0 && !await database.outbox.where("pushPriority").equals(1).first()) {
      const { resend } = await readSyncState(database);
      if (resend?.total && !resend.completedAt) update.resend = { ...resend, completedAt: at };
    }
    await saveSyncState(database, update);
  });
  const restoreRefused = unsendableRestore || (restore && rejectedCount > unsendable.length);
  return { sent: included.length, accepted: accepted.size, rejected: rejectedCount, remaining: await database.outbox.count(), ...(restoreRefused ? { restoreRefused: true } : {}) };
}
