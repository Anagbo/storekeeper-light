import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { OwnerOnlyError } from "../src/db/ownerOnly.js";
import { createProduct, removeProduct, updateProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { correctDeliveryLine, DeliveryError, recordStockAdjust, recordStockArrived, recordStockCount, setTrackStock, undoStockArrivedSave } from "../src/db/stock.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { CAPABILITIES } from "../src/sync/capabilities.js";
import { applyPullPage } from "../src/sync/pull.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import { chooseSeller, resetSellingAs } from "../src/sync/sellingAs.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { saleLine } from "./helpers/builders.js";

// rules_global.delivery_correction (D6 run 1), the data layer: what a Stock arrived Save gives back, the
// correction of one delivery line, and the 10-second Undo of a whole Save.
const HOUR = 3_600_000;
const SECOND = 1_000;
// Noon of a fixed day, in the past of every clock this runs on.
const NOON = new Date(2026, 10, 18, 12).getTime();

let shopId;

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  shopId = currentShopId();
  resetSellerListMemory();
  resetSellingAs();
});
afterEach(() => resetSellingAs());
after(() => closeShop());

// A counted item without any stock event yet.
const item = (name, fields = {}) =>
  createProduct({ name, pricePesewas: 500, costPricePesewas: 300, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null }, ...fields });
const arrive = (lines, fields = {}) => recordStockArrived({ lines, now: NOON, ...fields });
const signIn = (role) => rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });

test("a Save gives back the cost and price before it, the event ids and the deliveryId, and stores none of it", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const plain = await item("Plain", { pricePesewas: null, costPricePesewas: null });
  const saved = await arrive([
    { productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 350, newPricePesewas: 600 },
    { productId: sugar.id, quantityMilli: 2_000 },
    { productId: plain.id, quantityMilli: 3_000, unitCostPesewas: 100, newPricePesewas: 200 },
    // The same item twice in one Save: the second line starts from what the first one set.
    { productId: rice.id, quantityMilli: 4_000, unitCostPesewas: 360, newPricePesewas: 600 }
  ]);
  assert.deepEqual(saved.undo, {
    deliveryId: saved[0].deliveryId,
    lines: [
      { stockEventId: saved[0].id, productId: rice.id, itemBefore: { cost_price_pesewas: 300, defaultPricePesewas: 500 }, itemSet: { cost_price_pesewas: 350, defaultPricePesewas: 600 } },
      { stockEventId: saved[1].id, productId: sugar.id, itemBefore: { cost_price_pesewas: 300, defaultPricePesewas: 500 }, itemSet: {} },
      { stockEventId: saved[2].id, productId: plain.id, itemBefore: { cost_price_pesewas: null, defaultPricePesewas: null }, itemSet: { cost_price_pesewas: 100, defaultPricePesewas: 200 } },
      { stockEventId: saved[3].id, productId: rice.id, itemBefore: { cost_price_pesewas: 350, defaultPricePesewas: 600 }, itemSet: { cost_price_pesewas: 360 } }
    ]
  });
  for (const event of saved) {
    assert.deepEqual(await db.stockEvents.get(event.id), event);
    assert.equal("itemBefore" in event || "itemSet" in event || "undo" in event, false);
  }
});

const onHand = async ({ id }) => (await db.products.get(id)).onHandMilli;
const costOf = async ({ id }) => (await db.products.get(id)).cost_price_pesewas;
const dump = async () => Object.fromEntries(await Promise.all(["products", "stockEvents", "transactions", "outbox"]
  .map(async (name) => [name, await db.table(name).toArray()])));

// Refused with this code, and nothing at all was written.
async function refused(code, save) {
  const before = await dump();
  await assert.rejects(save, (error) => {
    assert.equal(error.code, code);
    assert.equal(error instanceof (code === "notAllowed" ? OwnerOnlyError : DeliveryError), true);
    return true;
  });
  assert.deepEqual(await dump(), before, `${code}: nothing written`);
}
const batchesOf = async ({ id }) => (await loadStockBatches({ productIds: [id], withCost: true })).get(id);

test("a correction: one reversal and one new event at the same place, and on hand = before - old + new", async () => {
  const rice = await item("Rice");
  const [first] = await arrive([{ productId: rice.id, quantityMilli: 100_000, unitCostPesewas: 300 }]);
  await arrive([{ productId: rice.id, quantityMilli: 10_000, unitCostPesewas: 350 }], { now: NOON + HOUR });
  await recordCashSale({ amountPesewas: 6_000, saleItems: [saleLine({ productId: rice.id, quantity: 12, unitPricePesewas: 500 })], now: NOON + 2 * HOUR });
  assert.equal(await onHand(rice), 98_000);

  const now = NOON + 3 * HOUR;
  const { reversal, event } = await correctDeliveryLine({ stockEventId: first.id, quantityMilli: 10_000, unitCostPesewas: 320, now });
  assert.deepEqual([reversal.kind, reversal.signedQuantityMilli, reversal.reversalOf, reversal.createdAt], ["in", -100_000, first.id, now]);
  assert.deepEqual(
    [event.kind, event.signedQuantityMilli, event.unitCostPesewas, event.deliveryId, event.arrivedAt, event.createdAt, event.correctionOf, "reversalOf" in event],
    ["in", 10_000, 320, first.deliveryId, NOON, now, first.id, false]
  );
  assert.deepEqual(await db.stockEvents.get(first.id), first, "the old event stays as it was");
  assert.equal(await onHand(rice), 98_000 - 100_000 + 10_000);
  const { batches, onHandMilli } = await batchesOf(rice);
  assert.equal(onHandMilli, 8_000);
  assert.deepEqual(batches.map((batch) => [batch.id === event.id, batch.soldMilli, batch.costOfSoldPesewas]), [[true, 10_000, 3_200], [false, 2_000, 700]]);
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
});

test("a correction that changes nothing leaves every batch figure where it was, also for backdated lines of one day", async () => {
  const rice = await item("Rice");
  const arrivedAt = new Date(2026, 10, 15).getTime();
  const lines = [];
  for (const [index, cost] of [300, 350, 400].entries()) {
    lines.push((await arrive([{ productId: rice.id, quantityMilli: 5_000, unitCostPesewas: cost }], { arrivedAt, now: NOON + index * HOUR }))[0]);
  }
  await recordCashSale({ amountPesewas: 3_500, saleItems: [saleLine({ productId: rice.id, quantity: 7, unitPricePesewas: 500 })], now: NOON + 4 * HOUR });
  const figures = async () => (await batchesOf(rice)).batches.map(({ id: _id, recordedAt: _recorded, ...batch }) => batch);
  const before = await figures();
  let last = lines[0];
  for (const hour of [5, 6]) {
    ({ event: last } = await correctDeliveryLine({ stockEventId: last.id, quantityMilli: 5_000, unitCostPesewas: 300, now: NOON + hour * HOUR }));
    assert.equal(last.arrivedAt, arrivedAt);
    assert.deepEqual(await figures(), before);
  }
});

test("quantity zero removes the line: the reversal alone, on hand may go below zero, the item cost stays", async () => {
  const rice = await item("Rice");
  const [line] = await arrive([{ productId: rice.id, quantityMilli: 10_000, unitCostPesewas: 350 }]);
  await recordCashSale({ amountPesewas: 1_000, saleItems: [saleLine({ productId: rice.id, quantity: 2, unitPricePesewas: 500 })], now: NOON + HOUR });
  const { reversal, event } = await correctDeliveryLine({ stockEventId: line.id, quantityMilli: 0, now: NOON + 2 * HOUR });
  assert.equal(event, null);
  assert.equal(reversal.reversalOf, line.id);
  assert.equal(await db.stockEvents.count(), 2);
  assert.equal(await onHand(rice), -2_000);
  assert.equal(await costOf(rice), 350);
});

test("the item cost follows only the newest delivery, by the order of the batches, and is sent like any item edit", async () => {
  const rice = await item("Rice");
  const [backdated] = await arrive([{ productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 310 }], { now: NOON + HOUR, arrivedAt: new Date(2026, 10, 10).getTime() });
  const [newest] = await arrive([{ productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 350 }]);
  assert.equal(await costOf(rice), 350);
  await db.outbox.clear();

  // Saved later, but it arrived earlier: not the newest.
  const { event } = await correctDeliveryLine({ stockEventId: backdated.id, quantityMilli: 1_000, unitCostPesewas: 320, now: NOON + 2 * HOUR });
  assert.equal(event.unitCostPesewas, 320);
  assert.equal(await costOf(rice), 350);
  assert.equal((await db.outbox.toArray()).some(({ table }) => table === "products"), false);

  const second = await correctDeliveryLine({ stockEventId: newest.id, quantityMilli: 1_000, unitCostPesewas: 360, now: NOON + 3 * HOUR });
  assert.equal(await costOf(rice), 360);
  const rows = (await db.outbox.toArray()).filter(({ table }) => table === "products");
  assert.deepEqual(rows.map(({ recordId, kind, fields }) => [recordId, kind, fields]), [[rice.id, "thing", ["cost_price_pesewas"]]]);

  // Only the quantity is wrong: a cost the owner has set on the item since is not touched.
  await updateProduct(rice.id, { name: "Rice", pricePesewas: 500, costPricePesewas: 400 });
  await correctDeliveryLine({ stockEventId: second.event.id, quantityMilli: 2_000, unitCostPesewas: 360, now: NOON + 4 * HOUR });
  assert.equal(await costOf(rice), 400);
});

test("a blank cost takes the item's cost, as a delivery does; without one there is no cost field", async () => {
  const rice = await item("Rice");
  const plain = await item("Plain", { costPricePesewas: null });
  const [a, b] = await arrive([{ productId: rice.id, quantityMilli: 1_000 }, { productId: plain.id, quantityMilli: 1_000 }]);
  const first = await correctDeliveryLine({ stockEventId: a.id, quantityMilli: 2_000, now: NOON + HOUR });
  const second = await correctDeliveryLine({ stockEventId: b.id, quantityMilli: 2_000, now: NOON + HOUR });
  assert.equal(first.event.unitCostPesewas, 300);
  assert.equal("unitCostPesewas" in second.event, false);
  assert.equal(await costOf(rice), 300);
});

test("refused after a count or an adjustment of that item; a count before it, or of another item, does not matter", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  await recordStockCount({ productId: rice.id, countedQuantityMilli: 5_000, now: NOON - HOUR });
  const [a, b] = await arrive([{ productId: rice.id, quantityMilli: 1_000 }, { productId: sugar.id, quantityMilli: 1_000 }]);
  await recordStockCount({ productId: sugar.id, countedQuantityMilli: 9_000, now: NOON + 1 });
  await refused("countedSince", () => correctDeliveryLine({ stockEventId: b.id, quantityMilli: 2_000, now: NOON + HOUR }));
  await refused("countedSince", () => correctDeliveryLine({ stockEventId: b.id, quantityMilli: 0, now: NOON + HOUR }));
  const { event } = await correctDeliveryLine({ stockEventId: a.id, quantityMilli: 2_000, now: NOON + HOUR });
  await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -1_000, reason: "damaged", now: NOON + 2 * HOUR });
  await refused("countedSince", () => correctDeliveryLine({ stockEventId: event.id, quantityMilli: 3_000, now: NOON + 3 * HOUR }));
});

// Runs `work` after the save was asked for and its first checks passed, just before its transaction opens.
function beforeTransaction(work) {
  const shop = currentShopDatabase();
  const open = shop.transaction;
  shop.transaction = function (...args) {
    shop.transaction = open;
    return work().then(() => open.apply(shop, args));
  };
  return () => { shop.transaction = open; };
}

test("a count saved between the check and the write is seen inside the transaction", async () => {
  const rice = await item("Rice");
  const saved = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  const restore = beforeTransaction(() => recordStockCount({ productId: rice.id, countedQuantityMilli: 4_000, now: NOON + SECOND }));
  await assert.rejects(correctDeliveryLine({ stockEventId: saved[0].id, quantityMilli: 2_000, now: NOON + 2 * SECOND }), { code: "countedSince" });
  restore();
  assert.equal(await db.stockEvents.count(), 2, "the delivery and the count");
  assert.equal(await onHand(rice), 4_000);
});

test("corrected twice, removed twice, or a reversal, a count or nothing at all: refused", async () => {
  const rice = await item("Rice");
  const [line] = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  const correct = (stockEventId, quantityMilli = 2_000) => () => correctDeliveryLine({ stockEventId, quantityMilli, now: NOON + HOUR });
  // Two taps at the same moment: one goes through.
  const both = await Promise.allSettled([correct(line.id)(), correct(line.id)()]);
  assert.deepEqual(both.map(({ status, reason }) => reason?.code ?? status).sort(), ["alreadyCorrected", "fulfilled"]);
  const { reversal } = both.find(({ value }) => value).value;
  assert.equal(await onHand(rice), 2_000);
  await refused("alreadyCorrected", correct(line.id));
  await refused("alreadyCorrected", correct(line.id, 0));
  await refused("notFound", correct(reversal.id));
  await refused("notFound", correct(rice.id));
  await refused("notFound", correct(undefined));
  const count = await recordStockCount({ productId: rice.id, countedQuantityMilli: 9_000, now: NOON + HOUR });
  await refused("notFound", correct(count.id));
});

test("an item that was removed, or is no longer counted: notFound", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const [a, b] = await arrive([{ productId: rice.id, quantityMilli: 1_000 }, { productId: sugar.id, quantityMilli: 1_000 }]);
  await removeProduct(rice.id);
  await setTrackStock(sugar.id, false);
  for (const { id } of [a, b]) await refused("notFound", () => correctDeliveryLine({ stockEventId: id, quantityMilli: 2_000, now: NOON + HOUR }));
});

test("a wrong quantity or cost writes nothing", async () => {
  const rice = await item("Rice");
  const [line] = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  const before = await dump();
  for (const input of [{ quantityMilli: -1 }, { quantityMilli: 1.5 }, {}, { quantityMilli: 1_000, unitCostPesewas: -1 }, { quantityMilli: 1_000, unitCostPesewas: 0.5 }]) {
    await assert.rejects(correctDeliveryLine({ stockEventId: line.id, now: NOON + HOUR, ...input }), TypeError);
  }
  assert.deepEqual(await dump(), before);
});

test("a salesperson may not correct; correct_debts without set_costs may not change the cost", async () => {
  const rice = await item("Rice");
  const [line] = await arrive([{ productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 350 }]);
  await signIn("salesperson");
  for (const quantityMilli of [0, 2_000]) await refused("notAllowed", () => correctDeliveryLine({ stockEventId: line.id, quantityMilli, now: NOON + HOUR }));

  const some = CAPABILITIES.filter((name) => name !== "set_costs");
  await rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson", capabilities: some, limits: {}, planId: "test" }, { replace: true });
  await refused("notAllowed", () => correctDeliveryLine({ stockEventId: line.id, quantityMilli: 2_000, unitCostPesewas: 360, now: NOON + HOUR }));
  const { event } = await correctDeliveryLine({ stockEventId: line.id, quantityMilli: 2_000, now: NOON + HOUR });
  assert.equal("unitCostPesewas" in event, false);
});

test("a shared phone: refused while a salesperson is chosen on 87", async () => {
  const rice = await item("Rice");
  const saved = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  const kofi = { userId: "c3", name: "Kofi", pinSet: false };
  const esi = { userId: "o1", name: "Esi", pinSet: false };
  await rememberShopAccounts([shopId], { userId: "o1", role: "salesperson", capabilities: CAPABILITIES, limits: {}, planId: "test" }, { replace: true });
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [kofi, esi] });
  chooseSeller(kofi, shopId);
  await refused("notAllowed", () => correctDeliveryLine({ stockEventId: saved[0].id, quantityMilli: 2_000, now: NOON + SECOND }));
  await refused("notAllowed", () => undoStockArrivedSave(saved.undo, { now: NOON + SECOND }));
  chooseSeller(esi, shopId);
  await correctDeliveryLine({ stockEventId: saved[0].id, quantityMilli: 2_000, now: NOON + SECOND });
});

const priceOf = async ({ id }) => (await db.products.get(id)).defaultPricePesewas;

test("Undo of a Save: every line reversed once, no new event, cost and price as before, and all of it is sent", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const plain = await item("Plain", { pricePesewas: null, costPricePesewas: null });
  const earlier = await arrive([{ productId: rice.id, quantityMilli: 7_000 }], { now: NOON - HOUR });
  const saved = await arrive([
    { productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 350, newPricePesewas: 600 },
    { productId: sugar.id, quantityMilli: 2_000 },
    { productId: plain.id, quantityMilli: 3_000, unitCostPesewas: 100, newPricePesewas: 200 },
    { productId: rice.id, quantityMilli: 4_000, unitCostPesewas: 360, newPricePesewas: 650 }
  ]);
  assert.deepEqual([await onHand(rice), await costOf(rice), await priceOf(rice)], [12_000, 360, 650]);
  await db.outbox.clear();

  const reversals = await undoStockArrivedSave(saved.undo, { now: NOON + 9_900 });
  assert.deepEqual(reversals.map(({ reversalOf }) => reversalOf).sort(), saved.map(({ id }) => id).sort());
  const events = await db.stockEvents.toArray();
  assert.equal(events.length, earlier.length + 2 * saved.length);
  assert.equal(events.some((event) => "correctionOf" in event), false);
  assert.deepEqual([await onHand(rice), await onHand(sugar), await onHand(plain)], [7_000, 0, 0]);
  assert.deepEqual([await costOf(rice), await costOf(sugar), await costOf(plain)], [300, 300, null]);
  assert.deepEqual([await priceOf(rice), await priceOf(sugar), await priceOf(plain)], [500, 500, null]);
  const rows = await db.outbox.toArray();
  assert.equal(rows.filter(({ table }) => table === "stockEvents").length, saved.length);
  assert.deepEqual([...new Set(rows.filter(({ table }) => table === "products").map(({ recordId }) => recordId))].sort(), [rice.id, plain.id].sort());
  assert.deepEqual((await checkLedgerConsistency()).issues, []);

  await refused("alreadyCorrected", () => undoStockArrivedSave(saved.undo, { now: NOON + 9_950 }));
});

test("Undo of a Save: ten seconds, and never when the clock went back", async () => {
  const rice = await item("Rice");
  const line = [{ productId: rice.id, quantityMilli: 1_000 }];
  const { undo } = await arrive(line);
  for (const now of [NOON + 10_100, NOON + 10_001, NOON - 1, NOON + HOUR]) await refused("expired", () => undoStockArrivedSave(undo, { now }));
  await undoStockArrivedSave(undo, { now: NOON + 9_900 });
  for (const now of [NOON, NOON + 10_000]) await undoStockArrivedSave((await arrive(line)).undo, { now });
  assert.equal(await onHand(rice), 0);

  // A backdated delivery counts from the Save, not from the day it arrived.
  const dated = await arrive(line, { arrivedAt: new Date(2026, 10, 10).getTime() });
  await undoStockArrivedSave(dated.undo, { now: NOON + SECOND });
  assert.equal(await onHand(rice), 0);
});

test("Undo of a Save never overwrites a later edit, or a change from another phone; the other one still goes back", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const { undo } = await arrive([rice, sugar].map(({ id }) => ({ productId: id, quantityMilli: 1_000, unitCostPesewas: 350, newPricePesewas: 600 })));
  await updateProduct(rice.id, { name: "Rice", pricePesewas: 600, costPricePesewas: 375 });
  // Pulled: written as it comes, with its own clock.
  const t = Date.now() + SECOND;
  const things = [{
    id: sugar.id, shopId, kind: "product", data: { defaultPricePesewas: 700 }, fieldClock: { defaultPricePesewas: { t, d: "other-phone" } }, updatedAt: t, seq: 1
  }];
  assert.equal(await applyPullPage(currentShopDatabase(), { events: [], things, cursor: 1 }, t), 1);

  await undoStockArrivedSave(undo, { now: NOON + SECOND });
  assert.deepEqual([await costOf(rice), await priceOf(rice)], [375, 500]);
  assert.deepEqual([await costOf(sugar), await priceOf(sugar)], [300, 700]);
  assert.deepEqual([await onHand(rice), await onHand(sugar)], [0, 0]);
});

test("Undo of a Save is all or nothing: one line counted since, corrected or no longer counted refuses the whole", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const both = () => arrive([rice, sugar].map(({ id }) => ({ productId: id, quantityMilli: 1_000, unitCostPesewas: 350 })));
  const now = NOON + 5 * SECOND;

  const corrected = await both();
  await correctDeliveryLine({ stockEventId: corrected[1].id, quantityMilli: 2_000, now: NOON + SECOND });
  await refused("alreadyCorrected", () => undoStockArrivedSave(corrected.undo, { now }));

  const counted = await both();
  await recordStockCount({ productId: sugar.id, countedQuantityMilli: 9_000, now: NOON + SECOND });
  await refused("countedSince", () => undoStockArrivedSave(counted.undo, { now }));

  // Counted between the check and the write (a pull can bring one too).
  const later = await arrive([{ productId: rice.id, quantityMilli: 1_000 }], { now: NOON + 2 * SECOND });
  const restore = beforeTransaction(() => recordStockCount({ productId: rice.id, countedQuantityMilli: 4_000, now: NOON + 3 * SECOND }));
  await assert.rejects(undoStockArrivedSave(later.undo, { now }), { code: "countedSince" });
  restore();
  assert.equal(await onHand(rice), 4_000);

  const off = await arrive([rice, sugar].map(({ id }) => ({ productId: id, quantityMilli: 1_000 })), { now: NOON + 4 * SECOND });
  await setTrackStock(sugar.id, false);
  await refused("notFound", () => undoStockArrivedSave(off.undo, { now }));
  await refused("notFound", () => undoStockArrivedSave(undefined, { now }));
  await refused("notFound", () => undoStockArrivedSave({ ...off.undo, deliveryId: "another" }, { now }));
});

test("Undo of a Save: refused for a salesperson, their own Save too", async () => {
  const rice = await item("Rice");
  await signIn("salesperson");
  const { undo } = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  await refused("notAllowed", () => undoStockArrivedSave(undo, { now: NOON + SECOND }));
});

test("a salesperson's Save gives back no cost, also on a phone that still holds one", async () => {
  const rice = await item("Rice");
  await signIn("salesperson");
  const { undo } = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  assert.deepEqual(undo.lines.map(({ itemBefore, itemSet }) => [itemBefore, itemSet]), [[{ cost_price_pesewas: null, defaultPricePesewas: 500 }, {}]]);
});
