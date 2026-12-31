import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance } from "../src/db/debtLedger.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { correctDeliveryLine, recordStockArrived, recordStockCounts, setTrackStock } from "../src/db/stock.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { newestFirst, readShopChanges, shopChangeRows, viewerEventRows } from "../src/pos/undoneAndChanged.js";
import { useTestShop } from "./helpers/backupShop.js";

// rules_global.view_only_owner point 7: the rows of Undone and changed, made from what the app's own saves write and from
// the answers of `changes` and `viewer-events` as the contract has them.

const at = (time, day = "2026-12-30") => new Date(`${day}T${time}:00`).getTime();
const DAY = { start: at("00:00"), end: at("00:00", "2026-12-31") };

after(async () => { db.close(); await db.delete(); });
beforeEach(async () => {
  await useTestShop();
  await Promise.all(["transactions", "payments", "debts", "customers", "products", "stockEvents", "syncState", "outbox"].map((name) => db.table(name).clear()));
});

async function rowsOf({ seesProfit = true, range = DAY, people = [], changes = [] } = {}) {
  await db.syncState.bulkPut([{ key: "viewerPeople", people }, { key: "viewerChanges:0000000000000001", rows: changes }]);
  return newestFirst(shopChangeRows(await readShopChanges(db, range), { ...range, seesProfit }));
}
const short = ({ kind, at: time, before, after: now, name, lines }) => [kind, new Date(time).toTimeString().slice(0, 5), name ?? lines.map((line) => `${line.quantityMilli / 1000} ${line.name}`).join(), before, now];
const item = async (name) => {
  const { id } = await createProduct({ name, defaultPricePesewas: 12_500 });
  return setTrackStock(id, true);
};
const lineOf = (product, quantityMilli) => ({ productId: product.id, name: product.name, quantityMilli, unit: "piece", unitPricePesewas: 12_500 });

test("an undone sale: its items, who undid it and when it was undone, not when it was sold", async () => {
  const tube = await item("Tyre tube 14 inch");
  const sale = await recordCashSale({ amountPesewas: 25_000, saleItems: [lineOf(tube, 2_000)], now: at("14:02") });
  await undoCashSale(sale.id, { from: "details", now: at("14:20") });
  await db.transactions.update(sale.id, { actorId: "ama" });
  await db.transactions.where("type").equals("income_reversal").modify({ actorId: "kofi" });
  const [row, ...others] = await rowsOf({ people: [{ id: "ama", name: "ama boateng" }, { id: "kofi", name: "Kofi" }] });
  assert.deepEqual(others, []);
  assert.deepEqual(short(row), ["saleUndone", "14:20", "2 Tyre tube 14 inch", 25_000, 0]);
  assert.deepEqual([row.who, row.soldBy, row.soldAt], ["Kofi", "Ama Boateng", at("14:02")]);
});

test("the period is that of the undoing: sold and undone in different periods, the row stands in the later one", async () => {
  const sale = await recordCashSale({ amountPesewas: 1_000, now: at("10:00") });
  await undoCashSale(sale.id, { from: "details", now: at("14:20") });
  assert.equal((await rowsOf({ range: { start: at("09:00"), end: at("11:00") } })).length, 0);
  assert.equal((await rowsOf({ range: { start: at("14:00"), end: at("15:00") } })).length, 1);
});

test("a payment of two parts that was undone is one row; a corrected debt has the balance before and after", async () => {
  const { debtId } = await recordCreditSale({ name: "Yaw Mensah", amountPesewas: 60_000, now: at("08:00") });
  const { collectionId } = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 15_000 }, { paymentMethod: "momo", amountPesewas: 5_000 }], now: at("12:47") });
  await undoDebtCollection({ collectionId, now: at("12:47") + 5_000 });
  const saved = await db.debts.get(debtId);
  await correctDebtBalance({ debtId, expectedUpdatedAt: saved.updatedAt, newBalancePesewas: 35_000, reasonCode: "wrong_amount", now: at("13:30") });
  assert.deepEqual((await rowsOf()).map(short), [
    ["debtCorrected", "13:30", "Yaw Mensah", 60_000, 35_000],
    ["paymentUndone", "12:47", "Yaw Mensah", 20_000, 0]
  ]);
});

test("a return and its undo are two rows, each at its own time: items, receipt, customer and money, never a cost", async () => {
  const tube = await item("Tyre tube");
  const { id } = await recordCreditSale({ name: "yaw mensah", amountPesewas: 25_000, saleItems: [lineOf(tube, 2_000)], now: at("08:00", "2026-12-28") }).then(() => db.transactions.toCollection().first());
  await db.transactions.update(id, { receipt_no: "2612-00007" });
  const sale = await db.transactions.get(id);
  const returned = { id: "return-1", actorId: "ama", ...returnRecord({ sale, offDebtPesewas: 8_500, paidBackPesewas: 4_000, paidBackMethod: "cash", now: at("10:00"),
    lines: [{ lineIndex: 0, productId: tube.id, quantityMilli: 1_000, refundPesewas: 12_500, destination: "damaged" }] }) };
  await db.transactions.bulkPut([returned, { id: "undo-1", actorId: "kofi", ...returnUndoRecord({ returned, now: at("11:30") }) }]);
  const people = [{ id: "ama", name: "ama boateng" }, { id: "kofi", name: "Kofi" }];
  const rows = await rowsOf({ people });
  assert.deepEqual(rows.map((row) => [row.kind, new Date(row.at).toTimeString().slice(0, 5), row.who]), [["returnUndone", "11:30", "Kofi"], ["itemsReturned", "10:00", "Ama Boateng"]]);
  for (const row of rows) {
    assert.deepEqual([row.lines, row.receiptNo, row.customer, row.returned, row.refunds], [[{ name: "Tyre tube", quantityMilli: 1_000, unit: "piece" }], "2612-00007", "Yaw Mensah", 12_500, 4_000]);
    assert.deepEqual(Object.keys(row).filter((key) => /cost|profit/i.test(key)), []);
  }
  assert.deepEqual(await rowsOf({ people, seesProfit: false }), rows, "the same with the switch off");
  // The return of an earlier day: only its undo is in this period, still with everything it was about.
  await db.transactions.update("return-1", { createdAt: at("10:00", "2026-12-29") });
  assert.deepEqual((await rowsOf()).map(({ kind, returned: money, lines }) => [kind, money, lines.length]), [["returnUndone", 12_500, 1]]);
});

test("deliveries and counts: corrected, removed, counted with its reason; the first quantity and an equal count are no rows", async () => {
  const [tube, nut] = [await item("Tyre tube"), await item("Wheel nut")];
  const [first, second] = await recordStockArrived({ lines: [{ productId: tube.id, quantityMilli: 50_000 }, { productId: nut.id, quantityMilli: 9_000 }], now: at("09:00") });
  await correctDeliveryLine({ stockEventId: first.id, quantityMilli: 45_000, now: at("10:20") });
  await correctDeliveryLine({ stockEventId: second.id, quantityMilli: 0, now: at("10:30") });
  await recordStockCounts({ counts: [{ productId: tube.id, countedQuantityMilli: 40_000, reason: "damaged" }], now: at("11:00") });
  await recordStockCounts({ counts: [{ productId: tube.id, countedQuantityMilli: 40_000 }], now: at("11:05") });
  const rows = await rowsOf();
  assert.deepEqual(rows.map(short), [
    ["stockCounted", "11:00", "Tyre tube", 45_000, 40_000],
    ["deliveryRemoved", "10:30", "Wheel nut", 9_000, 0],
    ["deliveryCorrected", "10:20", "Tyre tube", 50_000, 45_000]
  ]);
  assert.equal(rows[0].reason, "damaged");
});

test("a correction of the cost alone: the two costs with the switch, no row at all without it", async () => {
  const tube = await item("Tyre tube");
  const [line] = await recordStockArrived({ lines: [{ productId: tube.id, quantityMilli: 50_000, unitCostPesewas: 8_000 }], now: at("09:00") });
  await correctDeliveryLine({ stockEventId: line.id, quantityMilli: 50_000, unitCostPesewas: 7_000, now: at("10:20") });
  const [row, ...others] = await rowsOf();
  assert.deepEqual([short(row), row.as, others], [["deliveryCorrected", "10:20", "Tyre tube", 8_000, 7_000], "money", []]);
  assert.deepEqual(await rowsOf({ seesProfit: false }), []);
  // The server takes the costs out for him: the two lines are then the same.
  await db.stockEvents.toCollection().modify((event) => { delete event.unitCostPesewas; });
  assert.deepEqual(await rowsOf(), []);
});

const change = (n, kind, more = {}) => ({ n, kind, thing: "item", thingId: "i", name: "Tyre", levelName: null, old: null, new: null, byId: "kofi", byName: "kofi asante", at: at("13:05"), receivedAt: at("13:05"), ...more });

test("changes: prices, levels, deleted and brought back; a cost only with the switch, also when it is on the phone", async () => {
  const changes = [
    change(1, "price", { old: 125_000, new: 110_000 }),
    change(2, "level_price", { new: 100_000, levelName: "Wholesale" }),
    change(3, "level_price", { old: 90_000, levelName: "Wholesale" }),
    change(4, "cost", { old: 80_000, new: 85_000 }),
    change(5, "deleted"), change(6, "deleted", { thing: "customer", name: "yaw mensah" }),
    change(7, "restored"), change(8, "something_new")
  ];
  const rows = await rowsOf({ changes });
  assert.deepEqual(rows.map(({ kind, name, level, before, after: now }) => [kind, name, level, before, now]), [
    ["restored", "Tyre", undefined, null, null],
    ["customerDeleted", "Yaw Mensah", undefined, null, null],
    ["itemDeleted", "Tyre", undefined, null, null],
    ["cost", "Tyre", undefined, 80_000, 85_000],
    ["price", "Tyre", "Wholesale", 90_000, null],
    ["price", "Tyre", "Wholesale", null, 100_000],
    ["price", "Tyre", undefined, 125_000, 110_000]
  ], "for the same time the later one first");
  assert.ok(rows.every(({ who }) => who === "Kofi Asante"));
  assert.deepEqual((await rowsOf({ changes, seesProfit: false })).map(({ kind }) => kind), rows.map(({ kind }) => kind).filter((kind) => kind !== "cost"));
});

test("a phone with a wrong clock: more than a day away from the server's time, the server's counts", async () => {
  const wrong = change(1, "price", { at: at("13:05", "2024-01-01"), receivedAt: at("13:00") });
  const late = change(2, "price", { at: at("08:00"), receivedAt: at("20:00") });
  assert.deepEqual((await rowsOf({ changes: [wrong, late] })).map(({ at: time }) => time), [at("13:00"), at("08:00")]);
});

test("his switch turned off and on are rows of all his shops; the other events make none", () => {
  const event = (id, kind) => ({ id, viewerId: "v", viewerName: "Kwame Mensah", kind, byName: "Kofi", at: at("12:30") });
  const rows = viewerEventRows(["added", "added_again", "profit_off", "profit_on", "pin_reset", "phone_blocked", "phone_removed", "removed"].map((kind, index) => event(String(index), kind)), DAY);
  assert.deepEqual(rows.map(({ kind, name, who, allShops }) => [kind, name, who, allShops]), [["profitOff", "Kwame Mensah", "Kofi", true], ["profitOn", "Kwame Mensah", "Kofi", true]]);
  assert.deepEqual(viewerEventRows([event("1", "profit_off")], { start: at("13:00"), end: DAY.end }), []);
});
