import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { writeItemRecords } from "../db/envelopeBulk.js";
import { getMeta, META_KEY } from "../db/meta.js";
import { itemCostForEvent, soldMilliFor } from "../db/onHand.js";
import { normalizeCostInput, normalizeProductInput, normalizeStockInput, pendingProduct } from "../db/products.js";
import { runIdempotentSave } from "../db/saveAttempts.js";
import { arrivedAtOf, dateLimits } from "../lib/arrivedOn.js";
import { createId, isRecordId } from "../lib/ids.js";
import { can } from "../sync/role.js";
import { deriveOnHand, stockEventProblem } from "../utils/derivedStock.js";
import { MARK_CODES, OUTCOMES, SAVE_CODES, SAVE_NOTE_CODES } from "./codes.js";
import { UPLOAD_KINDS } from "./format.js";
import { ITEM_FIELDS, itemSeal } from "./itemFields.js";
import { keepOldValues, savedAtHere } from "./oldValues.js";
import { checkAgain } from "./readUpload.js";
import { assertMay, problemOf, refuse } from "./refusal.js";

// Saves the checked rows of a file (readUpload.js): one transaction, all of it or nothing. Still no words:
// { ok: true, kind, uploadId, savedAt, created, changed, arrived, deliveryId, notes } or { ok: false, problem },
// see SAVE_CODES. It never throws.
//
// - read: what readUpload gave, as it is, with the shopId of that moment;
// - uploadId: createId() once per confirmation screen, the same for every tap and every try;
// - ticked: the changes to existing items the owner ticked, [{ row, field }] with a field of the row's `changes`;
// - leftOut: the row numbers of usable rows the person left out: nothing of such a row is written;
// - agreedUploadId: the uploadId of the same_file answer the owner agreed to. Only that one: when the file was
//   saved once more in the meantime, by another tab for example, the answer comes again.
//
// Every record it makes or changes carries uploadId and uploadFingerprint as plain fields, so they travel inside
// `payload` and `changes`, where the server keeps them.

// The same file was saved before: the newest record that says so, with the time it was given the fingerprint.
function assertNotSavedBefore(records, savedAtOf, { fingerprint }, agreedUploadId) {
  let last = null;
  for (const record of records) {
    if (record.uploadFingerprint !== fingerprint) continue;
    const savedAt = savedAtOf(record);
    if (!last || savedAt > last.savedAt) last = { uploadId: record.uploadId, savedAt };
  }
  if (last && last.uploadId !== agreedUploadId) refuse(SAVE_CODES.sameFile, last);
}

// What the owner saw of a row and decided on. Not the nearly equal names, which are only a hint.
const seenOf = ({ row, usable, outcome, itemId, itemIds = [], values, changes, marks }) => JSON.stringify([
  row, usable, outcome, itemId, [...itemIds].sort(), values, changes, marks.filter(({ code }) => code !== MARK_CODES.similarName)
]);

// The rows against the items of this moment: a sync may have brought other ones since the file was read.
function assertStillTrue(read, products) {
  const now = checkAgain(read, products);
  const rows = read.rows.filter((row, index) => seenOf(row) !== seenOf(now[index])).map(({ row }) => row);
  if (rows.length) refuse(SAVE_CODES.checkAgain, { rows });
}

// Map(row -> fields). A tick on a change that is not there is a mistake of the caller.
function ticksOf(read, ticked, allowed) {
  const changeable = new Map(read.rows.map(({ row, changes }) => [row, changes.map(({ field }) => field)]));
  const ticks = new Map();
  for (const { row, field } of ticked) {
    if (!allowed.includes(field) || !changeable.get(row)?.includes(field)) throw new TypeError("Only a change of the file can be ticked.");
    ticks.set(row, [...(ticks.get(row) ?? []), field]);
  }
  return ticks;
}

// The rows to save: the usable ones, without those the person left out, which write nothing at all. A number that is no
// row of the file is a mistake of the caller.
function rowsToSave(read, leftOut) {
  const known = new Set(read.rows.map(({ row }) => row));
  if (!leftOut.every((row) => known.has(row))) throw new TypeError("Only a row of the file can be left out.");
  return read.rows.filter(({ row, usable }) => usable && !leftOut.includes(row));
}

const checkedEvent = (event) => {
  if (stockEventProblem(event)) throw new TypeError(`The stock event is not valid: ${stockEventProblem(event)}.`);
  return event;
};

// What the undo of a changed item needs: its values and the stamps of an earlier upload before this one, and `set`, the
// values this one gives it (undoPlan.js). Without set_costs no cost is among them.
function oldValuesOf(item, changes, mayCost) {
  const fields = Object.entries(ITEM_FIELDS);
  return {
    productId: item.id,
    ...Object.fromEntries(fields.map(([name, field]) => [name, item[field] ?? null])),
    ...(!mayCost && { costPesewas: null }),
    trackStock: item.trackStock === true,
    uploadId: item.uploadId ?? null,
    uploadFingerprint: item.uploadFingerprint ?? null,
    set: Object.fromEntries(fields.filter(([, field]) => field in changes).map(([name, field]) => [name, changes[field]]))
  };
}

// The one path of both kinds. `records({ stamp, products, byId, mayCost })` gives { added, edited, events,
// deliveryId, costRows }; `needs` are the capabilities, `findBefore` looks for the same file.
async function saveUpload({ kind, read, uploadId, content, tables, now, needs, findBefore, records }, database) {
  if (read?.ok !== true || read.kind !== kind) throw new TypeError("Only a file that was read can be saved.");
  if (!isRecordId(uploadId)) throw new TypeError("An upload needs an id.");
  // No amount in the content: it is kept in the settings as text.
  const attempt = { kind, fingerprint: read.fingerprint, ...content };
  return runIdempotentSave({ db: database, tables: [...tables, database.meta], attemptId: uploadId, content: attempt, now }, async () => {
    const meta = (await database.meta.get(META_KEY)) ?? (await getMeta(database));
    if (read.shopId !== meta.shopId) refuse(SAVE_CODES.otherShop);
    assertMay(...needs);
    const products = await database.products.toArray();
    await findBefore(products);
    assertStillTrue(read, products);

    const mayCost = can("set_costs");
    const stamp = { uploadId, uploadFingerprint: read.fingerprint };
    const { added = [], edited = [], events = [], deliveryId = null, costRows } = await records({
      stamp, mayCost, byId: new Map(products.map((item) => [item.id, item]))
    });
    if (!added.length && !edited.length && !events.length) refuse(SAVE_CODES.nothingToSave);
    // An item that only gets another on-hand is not changed by the upload: no name of it, no old values.
    const changed = edited.filter(({ changes }) => Object.keys(changes).length > 0);
    for (const { changes } of changed) Object.assign(changes, stamp);
    await writeItemRecords(database, { meta, now, added, edited, events });
    await keepOldValues(database, {
      uploadId, kind, savedAt: now, deliveryId,
      before: changed.map(({ current, changes }) => oldValuesOf(current, changes, mayCost)),
      createdItemIds: added.map(({ id }) => id),
      // As they were saved, in the same order: the undo deletes a new item only when nobody changed it.
      createdSeals: added.map(itemSeal),
      stockEventIds: events.map(({ id }) => id)
    });
    return {
      ok: true, kind, uploadId, savedAt: now, created: added.length, changed: changed.length,
      arrived: kind === UPLOAD_KINDS.stock ? events.length : 0, deliveryId,
      notes: costRows.length ? [{ code: SAVE_NOTE_CODES.costsLeftOut, rows: costRows }] : []
    };
  });
}

const tickText = (ticked) => ticked.map(({ row, field }) => `${row} ${field}`).sort();
const rowText = (leftOut) => [...new Set(leftOut)].sort((a, b) => a - b);

// A new item as createProduct makes it, with its opening count. mayCost false: no cost field at all, as the form.
function newItem({ name, values }, { stamp, mayCost, now }) {
  const { pricePesewas, costPesewas, unit, quantityMilli, lowStockAtMilli } = values;
  const counted = quantityMilli !== null;
  const { fields, countedQuantityMilli } = normalizeStockInput(counted
    ? { trackStock: true, unit, lowStockAtMilli, countedQuantityMilli: quantityMilli }
    : { trackStock: false });
  const details = normalizeProductInput({ name, pricePesewas, ...(mayCost && { costPricePesewas: costPesewas }) });
  // The unit is kept on an item that is not counted too.
  const item = Object.assign(pendingProduct({ ...details, unit, ...fields }), stamp, { createdAt: now, updatedAt: now });
  if (!counted) return { item, event: null };
  item.onHandMilli = countedQuantityMilli;
  // Counted with none: no event, as in addStockCount.
  if (countedQuantityMilli === 0) return { item, event: null };
  const cost = itemCostForEvent(item);
  return {
    item,
    event: checkedEvent({
      productId: item.id, kind: "count", countedQuantityMilli, signedQuantityMilli: countedQuantityMilli, opening: true,
      ...(cost !== null && { unitCostPesewas: cost }), note: "", createdAt: now, ...stamp
    })
  };
}

// The ticked changes of an existing item as fields of its record. Its quantity is never one of them.
function itemChanges({ name, values, changes }, fields, mayCost) {
  const to = Object.fromEntries(changes.filter(({ field }) => fields.includes(field)).map((change) => [change.field, change.to]));
  const record = {};
  if ("price" in to) record.defaultPricePesewas = normalizeProductInput({ name, pricePesewas: to.price }).defaultPricePesewas;
  if ("cost" in to && mayCost) record.cost_price_pesewas = normalizeCostInput({ costPricePesewas: to.cost });
  if ("warning" in to) {
    record.lowStockAtMilli = normalizeStockInput({ trackStock: true, unit: values.unit, lowStockAtMilli: to.warning }).fields.lowStockAtMilli;
  }
  return record;
}

// Items file: every usable new item, and of the existing ones only the ticked changes ("price", "cost", "warning");
// nothing of a row in `leftOut`.
export async function saveItemsUpload({ read, uploadId, ticked = [], leftOut = [], agreedUploadId = null, now = Date.now() }, database = currentShopDatabase()) {
  const shop = resolveDatabase(database);
  try {
    const ticks = ticksOf(read, ticked, ["price", "cost", "warning"]);
    const rows = rowsToSave(read, leftOut);
    const counts = rows.some(({ outcome, values }) => outcome === OUTCOMES.new && values.quantityMilli !== null);
    return await saveUpload({
      kind: UPLOAD_KINDS.items, read, uploadId, now,
      content: { ticked: tickText(ticked), leftOut: rowText(leftOut) },
      tables: [shop.products, shop.stockEvents],
      needs: ["edit_items", ...(counts ? ["count_stock"] : [])],
      // An undo gives an item the fingerprint of an earlier upload back, with the time of the undo: this phone knows
      // when that upload was made.
      async findBefore(products) {
        const savedAt = await savedAtHere(shop);
        assertNotSavedBefore(products, (item) => savedAt.get(item.uploadId) ?? item.fieldClock?.uploadFingerprint?.t ?? item.updatedAt, read, agreedUploadId);
      },
      records({ stamp, mayCost, byId }) {
        const made = { added: [], edited: [], events: [], costRows: [] };
        for (const row of rows) {
          const isNew = row.outcome === OUTCOMES.new;
          const fields = ticks.get(row.row) ?? [];
          if (!mayCost && (isNew ? row.values.costPesewas !== null : fields.includes("cost"))) made.costRows.push(row.row);
          if (isNew) {
            const { item, event } = newItem(row, { stamp, mayCost, now });
            made.added.push(item);
            if (event) made.events.push(event);
            continue;
          }
          const changes = itemChanges(row, fields, mayCost);
          if (Object.keys(changes).length) made.edited.push({ current: byId.get(row.itemId), changes });
        }
        return made;
      }
    }, shop);
  } catch (error) {
    return { ok: false, problem: problemOf(error) };
  }
}

// The start of the day (null for today, as Stock arrived saves it). A day that does not exist, a later one or one
// more than 60 days back is refused, where the form's save would quietly take today.
function arrivedAtOfFile(arrivedOn, now) {
  if (arrivedOn === dateLimits(new Date(now)).max) return null;
  const arrivedAt = arrivedAtOf(String(arrivedOn), new Date(now));
  if (arrivedAt === null || dateLimits(new Date(arrivedAt)).max !== arrivedOn) refuse(SAVE_CODES.dateNotValid);
  return arrivedAt;
}

// Stock file: one delivery with one "in" event per usable row, as recordStockArrived writes them. The cost of a row
// becomes the item's cost (of two rows, the last one's); a new selling price only when ticked ("price"), also in a
// row without a cost. Nothing of a row in `leftOut`. arrivedOn: the delivery date as yyyy-mm-dd, always given.
export async function saveStockUpload({ read, uploadId, arrivedOn, ticked = [], leftOut = [], agreedUploadId = null, now = Date.now() }, database = currentShopDatabase()) {
  const shop = resolveDatabase(database);
  try {
    const arrivedAt = arrivedAtOfFile(arrivedOn, now);
    const ticks = ticksOf(read, ticked, ["price"]);
    const rows = rowsToSave(read, leftOut);
    let held = [];
    return await saveUpload({
      kind: UPLOAD_KINDS.stock, read, uploadId, now,
      content: { ticked: tickText(ticked), leftOut: rowText(leftOut), arrivedOn },
      tables: [shop.products, shop.stockEvents, shop.transactions],
      // As the button on Stock arrived; a new selling price is an item edit, as in recordStockArrived.
      needs: ["upload_stock", "receive_stock", ...(ticked.length ? ["edit_items"] : [])],
      // The events of the file's own items: read once, also for the on-hand. The file named them the last time
      // too, on whichever phone that was, so no other event and no sale is looked at.
      async findBefore() {
        const productIds = [...new Set(read.rows.map(({ itemId }) => itemId).filter(Boolean))];
        // One request an item: anyOf walks the events one by one, which is much slower for a file of 500 items.
        held = (await Promise.all(productIds.map((productId) => shop.stockEvents.where("productId").equals(productId).toArray()))).flat();
        // Only the undo of an upload puts an uploadId on the event that takes a line back: a line corrected by hand
        // still says that the file was uploaded.
        const undone = new Set(held.filter(({ reversalOf, uploadId: undoneId }) => reversalOf && undoneId).map(({ reversalOf }) => reversalOf));
        assertNotSavedBefore(held.filter(({ id }) => !undone.has(id)), ({ createdAt }) => createdAt, read, agreedUploadId);
      },
      async records({ stamp, mayCost, byId }) {
        const deliveryId = createId();
        const items = new Map();
        const events = [];
        const costRows = [];
        for (const row of rows) {
          const { itemId: productId, values } = row;
          if (!items.has(productId)) items.set(productId, { current: byId.get(productId), changes: {} });
          const { current, changes } = items.get(productId);
          if (!mayCost && values.costPesewas !== null) costRows.push(row.row);
          Object.assign(changes, itemChanges(row, ticks.get(row.row) ?? [], mayCost));
          if (mayCost && values.costPesewas !== null) changes.cost_price_pesewas = normalizeCostInput({ costPricePesewas: values.costPesewas });
          // An empty cost: the item's own cost at this row, which an earlier row of the file may have set.
          const cost = itemCostForEvent({ ...current, ...changes });
          events.push(checkedEvent({
            id: createId(), productId, kind: "in", signedQuantityMilli: values.quantityMilli, deliveryId,
            ...(arrivedAt !== null && { arrivedAt }), ...(cost !== null && { unitCostPesewas: cost }),
            note: "", createdAt: now, ...stamp
          }));
        }
        const productIds = [...items.keys()];
        const onHand = !productIds.length ? new Map() : deriveOnHand({
          productIds, stockEvents: [...held, ...events], soldByProduct: await soldMilliFor(productIds, shop)
        });
        const edited = [...items].map(([productId, { current, changes }]) => ({
          current,
          changes: Object.fromEntries(Object.entries(changes).filter(([field, value]) => current[field] !== value)),
          onHandMilli: onHand.get(productId)
        }));
        return { edited, events, deliveryId, costRows };
      }
    }, shop);
  } catch (error) {
    return { ok: false, problem: problemOf(error) };
  }
}
