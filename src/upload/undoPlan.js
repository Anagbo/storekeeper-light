import { deriveOnHand } from "../utils/derivedStock.js";
import { firstOriginal } from "../utils/stockBatches.js";
import { STAY_CODES } from "./codes.js";
import { UPLOAD_KINDS } from "./format.js";
import { ITEM_FIELDS, itemSeal } from "./itemFields.js";

// rules_global.upload_undo points 4 and 5: what of an upload goes back, and what stays and why. Pure: no database and no
// clock. The question asks it, and the undo asks it again inside its transaction (undoUpload.js).
//
// - upload: what oldValues.js kept of it;
// - products: Map(id -> item) of now;
// - eventsOf: Map(item id -> all its stock events);
// - sold: Map(item id -> thousandths sold), undone sales left out: an item without one was not sold;
// - levelPriced: Set of the items with a price at a price level;
// - mayCost: may this person set costs.
//
// → { rows: [{ productId, stockEventId, goesBack, why }], goBack, stay, removed: [item id],
//     edited: [{ productId, changes }], reversed: [stock event], onHandOf: Map(item id -> thousandths after it) }
// rows: one for each row of the file that was saved. goBack and stay count items, each one once: an item stands in goBack
// when anything of it goes back.

const valueOf = (item, field) => item[field] ?? null;
const isGone = (item) => !item || (item.deletedAt ?? null) !== null;
const back = (row) => ({ ...row, goesBack: true, why: null });
const stays = (row, why) => ({ ...row, goesBack: false, why });

// The old values an existing item gets back: each one only while the item has exactly what the upload set. `whole`: all of
// them, so that nothing of this upload is left on the item.
function oldValuesFor(item, before, mayWrite) {
  const names = Object.keys(before.set);
  const same = names.filter((name) => valueOf(item, ITEM_FIELDS[name]) === before.set[name]);
  const given = same.filter(mayWrite);
  return {
    changes: Object.fromEntries(given.map((name) => [ITEM_FIELDS[name], before[name]])),
    whole: given.length === names.length,
    held: same.length > given.length
  };
}

// The stamps of the upload before this one, which may be none: the file no longer counts as uploaded before.
const stampsBefore = (item, before, { uploadId }) =>
  (item.uploadId === uploadId ? { uploadId: before.uploadId, uploadFingerprint: before.uploadFingerprint } : {});

function planItems({ upload, products, eventsOf, sold, levelPriced, mayCost }) {
  const startingCounts = new Set(upload.stockEventIds);
  const rows = [];
  const removed = [];
  const edited = [];
  upload.createdItemIds.forEach((productId, index) => {
    const item = products.get(productId);
    const why = isGone(item) ? STAY_CODES.deleted
      : sold.has(productId) ? STAY_CODES.sold
        : (eventsOf.get(productId) ?? []).some(({ id }) => !startingCounts.has(id)) ? STAY_CODES.counted
          : itemSeal(item) !== upload.createdSeals[index] || levelPriced.has(productId) ? STAY_CODES.changed : null;
    const row = { productId, stockEventId: null };
    rows.push(why ? stays(row, why) : back(row));
    if (!why) removed.push(productId);
  });
  for (const before of upload.before) {
    const { productId } = before;
    const row = { productId, stockEventId: null };
    const item = products.get(productId);
    if (isGone(item)) {
      rows.push(stays(row, STAY_CODES.deleted));
      continue;
    }
    const { changes, whole, held } = oldValuesFor(item, before, (name) => name !== "costPesewas" || mayCost);
    if (!Object.keys(changes).length) {
      rows.push(stays(row, held ? STAY_CODES.notAllowed : STAY_CODES.changed));
      continue;
    }
    rows.push(back(row));
    edited.push({ productId, changes: { ...changes, ...(whole && stampsBefore(item, before, upload)) } });
  }
  return { rows, removed, edited, reversed: [], onHandOf: new Map() };
}

// A delivery saved since, and not taken back, brought its own cost: the item's cost is then no longer the upload's. A
// corrected line keeps the place of the line it replaced, so a correction of an older delivery is no later one.
function hasLaterCost(events, upload, own, takenBack) {
  const byId = new Map(events.map((event) => [event.id, event]));
  return events.some((event) => event.kind === "in" && !event.reversalOf && !own.has(event.id) && !takenBack.has(event.id) &&
    Number.isSafeInteger(event.unitCostPesewas) && firstOriginal(event, byId).createdAt >= upload.savedAt);
}

function planStock({ upload, products, eventsOf, sold, mayCost }) {
  const own = new Set(upload.stockEventIds);
  const beforeOf = new Map(upload.before.map((before) => [before.productId, before]));
  const productIds = [...eventsOf.keys()];
  const onHand = deriveOnHand({ productIds, stockEvents: [...eventsOf.values()].flat(), soldByProduct: sold });
  const rows = [];
  const edited = [];
  const reversed = [];
  const onHandOf = new Map();
  for (const productId of productIds) {
    const item = products.get(productId);
    const events = eventsOf.get(productId);
    const takenBack = new Set(events.map(({ reversalOf }) => reversalOf).filter(Boolean));
    const lines = events.filter(({ id }) => own.has(id));
    const open = lines.filter(({ id }) => !takenBack.has(id));
    const quantityMilli = open.reduce((total, { signedQuantityMilli }) => total + signedQuantityMilli, 0);
    // Counted since: as isCountedSince (src/db/onHand.js). The rows of one item go back together, or its stock would hold
    // a part that nobody chose.
    const whyAll = isGone(item) ? STAY_CODES.deleted
      : item.trackStock !== true ? STAY_CODES.changed
        : events.some(({ kind, createdAt }) => (kind === "count" || kind === "adjust") && createdAt > upload.savedAt) ? STAY_CODES.counted
          : onHand.get(productId) - quantityMilli < 0 ? STAY_CODES.tooFew : null;
    for (const line of lines) {
      const row = { productId, stockEventId: line.id };
      const why = takenBack.has(line.id) ? STAY_CODES.corrected : whyAll;
      rows.push(why ? stays(row, why) : back(row));
    }
    if (whyAll || !open.length) continue;
    reversed.push(...open);
    onHandOf.set(productId, onHand.get(productId) - quantityMilli);
    const before = beforeOf.get(productId);
    const { changes, whole } = before
      ? oldValuesFor(item, before, (name) => name !== "costPesewas" || (mayCost && !hasLaterCost(events, upload, own, takenBack)))
      : { changes: {}, whole: false };
    edited.push({ productId, changes: { ...changes, ...(whole && open.length === lines.length && stampsBefore(item, before, upload)) } });
  }
  return { rows, removed: [], edited, reversed, onHandOf };
}

export function planUndo(facts) {
  const plan = facts.upload.kind === UPLOAD_KINDS.stock ? planStock(facts) : planItems(facts);
  const all = new Set(plan.rows.map(({ productId }) => productId));
  const goBack = new Set(plan.rows.filter(({ goesBack }) => goesBack).map(({ productId }) => productId)).size;
  return { ...plan, goBack, stay: all.size - goBack };
}
