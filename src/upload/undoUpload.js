import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { isDeleted, isOtherSellerChosen } from "../db/envelope.js";
import { writeItemRecords } from "../db/envelopeBulk.js";
import { getMeta, META_KEY } from "../db/meta.js";
import { soldMilliFor } from "../db/onHand.js";
import { runIdempotentSave } from "../db/saveAttempts.js";
import { createId, isRecordId } from "../lib/ids.js";
import { can } from "../sync/role.js";
import { stockEventProblem } from "../utils/derivedStock.js";
import { SAVE_CODES, UNDO_CODES } from "./codes.js";
import { UPLOAD_KINDS } from "./format.js";
import { forgetUpload, keptUpload } from "./oldValues.js";
import { assertMay, problemOf, refuse } from "./refusal.js";
import { planUndo } from "./undoPlan.js";
import { undoNeeds } from "./undoRights.js";

// Takes a whole upload back (rules_global.upload_undo): one transaction, everything that can go back or nothing. Not in
// the first load; no words, only codes; neither function throws.
//
// The records are those the app writes today for one item, so the history stays whole: a deleted item keeps its record
// and its events, an old price is a change like any other, and a delivery line is taken back with an opposite event
// (correctDeliveryLine with 0). That event carries the uploadId, which tells every phone that the upload was undone.

// Everything the plan looks at, each table read once for all rows.
async function planNow(database, upload) {
  const stock = upload.kind === UPLOAD_KINDS.stock;
  const own = stock ? (await database.stockEvents.bulkGet(upload.stockEventIds)).filter(Boolean) : [];
  // The items whose stock and sales matter: of an items file only the new ones.
  const watched = stock ? [...new Set(own.map(({ productId }) => productId))] : upload.createdItemIds;
  const productIds = [...new Set([...watched, ...upload.before.map(({ productId }) => productId)])];
  // One request an item, as in the save (saveUpload.js).
  const events = await Promise.all(watched.map((productId) => database.stockEvents.where("productId").equals(productId).toArray()));
  const products = new Map((await database.products.bulkGet(productIds)).filter(Boolean).map((item) => [item.id, item]));
  const levelPrices = upload.createdItemIds.length ? await database.itemPrices.toArray() : [];
  const plan = planUndo({
    upload, products,
    eventsOf: new Map(watched.map((productId, index) => [productId, events[index]])),
    sold: watched.length ? await soldMilliFor(watched, database) : new Map(),
    levelPriced: new Set(levelPrices.filter((price) => !isDeleted(price)).map(({ productId }) => productId)),
    mayCost: can("set_costs")
  });
  return { plan, products };
}

// Correcting a delivery is the owner's: on a shared phone nobody else may be chosen (assertMayCorrect, src/db/stock.js).
async function assertMayUndo(database, upload) {
  assertMay(...undoNeeds(upload));
  if (upload.kind === UPLOAD_KINDS.stock && await isOtherSellerChosen(database)) refuse(SAVE_CODES.notAllowed, { needs: "correct_debts" });
}

async function uploadToUndo(database, uploadId) {
  const upload = await keptUpload(database, uploadId);
  if (!upload) refuse(UNDO_CODES.gone);
  await assertMayUndo(database, upload);
  return upload;
}

// The numbers of the question: { ok: true, shopId, uploadId, goBack, stay } or { ok: false, problem }.
export async function askUndo({ uploadId }, database = currentShopDatabase()) {
  const shop = resolveDatabase(database);
  try {
    const { plan: { goBack, stay } } = await planNow(shop, await uploadToUndo(shop, uploadId));
    return { ok: true, shopId: (await getMeta(shop)).shopId, uploadId, goBack, stay };
  } catch (error) {
    return { ok: false, problem: problemOf(error) };
  }
}

function oppositeOf(event, { uploadId, at }) {
  const opposite = {
    id: createId(), productId: event.productId, kind: event.kind, signedQuantityMilli: -event.signedQuantityMilli,
    reversalOf: event.id, note: "", createdAt: at, uploadId
  };
  if (stockEventProblem(opposite)) throw new TypeError(`The stock event is not valid: ${stockEventProblem(opposite)}.`);
  return opposite;
}

// - question: what askUndo gave, as the person saw it. When its numbers are no longer true nothing is undone, and the
//   answer is undo_other_numbers with the new ones;
// - attemptId: createId() once per question, the same for every tap and every try.
// → { ok: true, uploadId, goBack, stay } or { ok: false, problem }
export async function undoUpload({ question, attemptId, now = Date.now() }, database = currentShopDatabase()) {
  const shop = resolveDatabase(database);
  const { uploadId, shopId, goBack, stay } = question;
  try {
    if (!isRecordId(attemptId)) throw new TypeError("An undo needs an id.");
    return await runIdempotentSave({
      db: shop, tables: [shop.products, shop.stockEvents, shop.transactions, shop.itemPrices, shop.meta],
      attemptId, content: { undo: uploadId, goBack, stay }, now
    }, async () => {
      const meta = (await shop.meta.get(META_KEY)) ?? (await getMeta(shop));
      if (shopId !== meta.shopId) refuse(SAVE_CODES.otherShop);
      const upload = await uploadToUndo(shop, uploadId);
      const { plan, products } = await planNow(shop, upload);
      if (!plan.goBack || plan.goBack !== goBack || plan.stay !== stay) refuse(UNDO_CODES.otherNumbers, { goBack: plan.goBack, stay: plan.stay });

      // Later than the upload, also when the clock of the phone went back: the later time wins on every phone.
      const at = Math.max(now, upload.savedAt + 1);
      await writeItemRecords(shop, {
        meta, now: at,
        edited: [
          // Without the fingerprint the file does not count as uploaded before. An item somebody deleted keeps it.
          ...plan.removed.map((productId) => ({ current: products.get(productId), changes: { deletedAt: at, uploadFingerprint: null } })),
          ...plan.edited.map(({ productId, changes }) => ({ current: products.get(productId), changes, onHandMilli: plan.onHandOf.get(productId) }))
        ],
        events: plan.reversed.map((event) => oppositeOf(event, { uploadId, at }))
      });
      await forgetUpload(shop, uploadId);
      return { ok: true, uploadId, goBack, stay };
    });
  } catch (error) {
    return { ok: false, problem: problemOf(error) };
  }
}
