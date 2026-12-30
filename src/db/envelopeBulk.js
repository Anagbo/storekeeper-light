import { createId } from "../lib/ids.js";
import { signalLocalSave } from "../sync/saveSignal.js";
import { actorIdNow, changedFields, newThingWithClock, nextClock, stampCommon } from "./envelope.js";
import { assertMayWrite } from "./ownerOnly.js";

// The central writer (envelope.js) for one save of many items: the same envelope, field clocks and outbox rows
// as addThing, updateThing and addEvent, but one write per table and one save signal, where one record at a time
// takes seconds for 500 rows on a slow phone. Not in the first load.
//
// Runs inside the caller's transaction (products, stockEvents, outbox). `meta` is the shop's local identity
// record, read in that same transaction.
// - added: new items, `onHandMilli` included when they are counted;
// - edited: [{ current, changes, onHandMilli }]: the item as read in this transaction, the fields to change (may be
//   none) and its on-hand, a cache that moves neither updatedAt nor a clock (undefined: left as it is);
// - events: new stock events.
export async function writeItemRecords(database, { meta, now, added = [], edited = [], events = [] }) {
  assertMayWrite(database);
  const { products, stockEvents, outbox } = database;
  const rows = [];
  const queue = (table, recordId, kind, fields) =>
    rows.push({ opId: createId(), table: table.name, recordId, kind, createdAt: now, tries: 0, lastError: "", ...(fields && { fields }) });

  for (const product of added) {
    stampCommon(product, meta, now);
    product.updatedAt ??= product.createdAt;
    product.deletedAt ??= null;
    queue(products, product.id, "thing", newThingWithClock(products, product, meta.deviceId));
  }

  const changed = [];
  for (const { current, changes, onHandMilli } of edited) {
    const fields = changedFields(products.name, current, changes, new Set(Object.keys(changes)));
    const newOnHand = onHandMilli !== undefined && onHandMilli !== current.onHandMilli;
    if (!fields.length && !newOnHand) continue;
    const record = { ...current, ...(newOnHand && { onHandMilli }) };
    if (fields.length) {
      Object.assign(record, changes, { updatedAt: now, fieldClock: nextClock(current.fieldClock, fields, now, meta.deviceId) });
      queue(products, record.id, "thing", fields);
    }
    changed.push(record);
  }

  for (const event of events) {
    stampCommon(event, meta, now);
    event.actorId ??= actorIdNow(meta);
    queue(stockEvents, event.id, "event");
  }

  // Written with `database.`, so that the scan of tests/outboxWritePaths.test.js sees them.
  if (added.length) await database.products.bulkAdd(added);
  if (changed.length) await database.products.bulkPut(changed);
  if (events.length) await database.stockEvents.bulkAdd(events);
  if (!rows.length) return;
  await outbox.bulkAdd(rows);
  // Inside the transaction, as in envelope.js: the sync status reads again when it commits.
  signalLocalSave({ shopId: database.shopId, createdAt: now, table: products.name });
}
