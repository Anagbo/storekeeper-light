import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { closeShop } from "../src/db/shops.js";
import { recomputeOnHand, recordStockArrived, recordStockCount } from "../src/db/stock.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { arrivedAtOf } from "../src/lib/arrivedOn.js";
import { createId } from "../src/lib/ids.js";
import { saveStockUpload } from "../src/upload/saveUpload.js";
import { saleLine } from "./helpers/builders.js";
import { assertNothingSaved, comparable, dayText, freshUploadShop, itemNamed, openAnotherShop, readRows, uploadStock, without } from "./helpers/uploadShop.js";

// Upload run 2, ITEM 2: the rows of a stock file in the database.

let shopId;
beforeEach(async () => { shopId = await freshUploadShop(); });
after(() => closeShop());

const HOUR = 3_600_000;
const eventsOf = async (name) => db.stockEvents.where("productId").equals((await itemNamed(name)).id).toArray();
const addItem = (name, { price = 500, cost = 400, count = 10, unit = "piece" } = {}) => createProduct({
  name, pricePesewas: price, costPricePesewas: cost, stock: { trackStock: true, unit, lowStockAtMilli: null, countedQuantityMilli: count * 1000 }
});
const sell = async (name, quantity, now = Date.now()) => {
  const { id } = await itemNamed(name);
  return recordCashSale({ amountPesewas: quantity * 500, saleItems: [saleLine({ productId: id, name, quantity, unitPricePesewas: 500 })], now });
};
const same = (record) => ({ ...record, shopId: "", ...(record.actorId && { actorId: "" }) });

// row of the file, the line Stock arrived sends, whether the price is ticked
const ARRIVALS = [
  ["with a cost", "Milo,24,4.50,", { quantityMilli: 24_000, unitCostPesewas: 450 }],
  ["with the cost it has", "Milo,24,4,", { quantityMilli: 24_000, unitCostPesewas: 400 }],
  ["without a cost: the item's own", "Milo,24,,", { quantityMilli: 24_000, unitCostPesewas: null }],
  ["with a new price", "Milo,24,4.50,6", { quantityMilli: 24_000, unitCostPesewas: 450, newPricePesewas: 600 }],
  ["three days ago", "Milo,24,4.50,", { quantityMilli: 24_000, unitCostPesewas: 450 }, 3]
];

for (const [what, row, line, daysBack = 0] of ARRIVALS) {
  test(`an arrival is the arrival the form saves, field by field: ${what}`, async () => {
    await addItem("Milo");
    await recordStockArrived({ lines: [{ productId: (await itemNamed("Milo")).id, ...line }], arrivedAt: arrivedAtOf(dayText(daysBack)) });
    const typed = await itemNamed("Milo");
    const [, typedEvent] = await eventsOf("Milo");
    await openAnotherShop();
    await addItem("Milo");
    const result = await uploadStock([row], { arrivedOn: dayText(daysBack) });
    assert.deepEqual([result.ok, result.arrived, result.created, result.notes], [true, 1, 0, []]);

    const uploaded = await itemNamed("Milo");
    // An item whose cost and price stay is not changed by the upload, so it does not name it.
    assert.equal(result.changed, uploaded.uploadId ? 1 : 0);
    assert.equal(uploaded.uploadId !== undefined, uploaded.cost_price_pesewas !== 400 || uploaded.defaultPricePesewas !== 500);
    assert.deepEqual(same(comparable(uploaded, { uploaded: Boolean(uploaded.uploadId) })), same(comparable(typed)));
    const [, event, ...more] = await eventsOf("Milo");
    assert.deepEqual(same(comparable(event, { uploaded: true })), same(comparable(typedEvent)));
    assert.deepEqual([event.deliveryId, event.arrivedAt, more], [result.deliveryId, typedEvent.arrivedAt, []]);
  });
}

test("one delivery for the file; the same item in two rows gives two events and the cost of the last row with one", async () => {
  for (const name of ["Milo", "Bread"]) await addItem(name);
  const result = await uploadStock(["Milo,10,4.20,", "Bread,5,,", "Milo,3,4.80,", "Milo,2,,"]);
  assert.deepEqual([result.arrived, result.changed], [4, 1]);
  const milo = (await eventsOf("Milo")).filter(({ kind }) => kind === "in");
  assert.deepEqual(milo.map(({ signedQuantityMilli, unitCostPesewas }) => [signedQuantityMilli, unitCostPesewas]), [[10_000, 420], [3000, 480], [2000, 480]]);
  const all = (await db.stockEvents.toArray()).filter(({ kind }) => kind === "in");
  assert.deepEqual([...new Set(all.map(({ deliveryId }) => deliveryId))], [result.deliveryId]);
  assert.deepEqual([(await itemNamed("Milo")).cost_price_pesewas, (await itemNamed("Milo")).onHandMilli], [480, 25_000]);
  assert.deepEqual([(await itemNamed("Bread")).cost_price_pesewas, (await itemNamed("Bread")).onHandMilli], [400, 15_000]);
  assert.equal((await db.outbox.toArray()).filter(({ recordId }) => milo.some(({ id }) => id === recordId)).length, 3);
});

test("a new selling price only when ticked, also in a row without a cost", async () => {
  for (const name of ["Milo", "Bread"]) await addItem(name);
  const read = await readRows("stock", ["Milo,10,,6.50", "Bread,5,4.10,7"]);
  const result = await saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), ticked: [{ row: 2, field: "price" }] });
  assert.equal(result.ok, true);
  const [milo, bread] = [await itemNamed("Milo"), await itemNamed("Bread")];
  assert.deepEqual([milo.defaultPricePesewas, milo.cost_price_pesewas], [650, 400]);
  assert.deepEqual([bread.defaultPricePesewas, bread.cost_price_pesewas], [500, 410]);
  assert.equal((await eventsOf("Milo")).at(-1).unitCostPesewas, 400);
});

test("a cost cannot be ticked away: a tick is for the price only", async (t) => {
  await addItem("Milo");
  const read = await readRows("stock", ["Milo,10,4.50,"]);
  t.mock.method(console, "error", () => {});
  await assertNothingSaved(() => saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), ticked: [{ row: 2, field: "cost" }] }), { code: "save_failed" });
});

test("the delivery date: today to 60 days back; anything else is refused with a code, never today instead", async () => {
  await addItem("Milo");
  const now = new Date(2027, 2, 15, 9, 30).getTime();
  const on = (arrivedOn) => uploadStock(["Milo,1,,"], { arrivedOn, now });
  for (const day of ["2027-03-16", "2027-01-13", "2027-02-30", "2027-02-29", "15/03/2027", "2027-3-1", "", null, undefined, now, "2026-03-15"]) {
    await assertNothingSaved(() => on(day), { code: "date_not_valid" });
  }
  const saved = [];
  for (const day of ["2027-03-15", "2027-03-14", "2027-01-14"]) {
    const read = await readRows("stock", [`Milo,${saved.length + 1},,`]);
    const { ok, deliveryId } = await saveStockUpload({ read, uploadId: createId(), arrivedOn: day, now });
    assert.equal(ok, true, day);
    saved.push((await eventsOf("Milo")).find((event) => event.deliveryId === deliveryId).arrivedAt);
  }
  assert.deepEqual(saved, [undefined, new Date(2027, 2, 14).getTime(), new Date(2027, 0, 14).getTime()]);
});

test("on hand is right for every item after sales, an undone sale and a count, also when the kept number was wrong", async () => {
  const start = Date.now() - 5 * HOUR;
  for (const name of ["Milo", "Bread", "Rice"]) await addItem(name, { unit: name === "Rice" ? "kg" : "piece" });
  await sell("Milo", 4, start + HOUR);
  const undone = await sell("Milo", 2);
  await undoCashSale(undone.id, { from: "strip" });
  await recordStockCount({ productId: (await itemNamed("Bread")).id, countedQuantityMilli: 3000 });
  await sell("Rice", 12, start + HOUR);
  await db.products.update((await itemNamed("Milo")).id, { onHandMilli: 999_000 });
  await uploadStock(["Milo,10,,", "Bread,10,4.10,", "Rice,2.5,,", "Milo,1,,"]);
  const onHand = async () => Object.fromEntries((await db.products.toArray()).map((item) => [item.name, item.onHandMilli]));
  const after = await onHand();
  assert.deepEqual(after, { Milo: 17_000, Bread: 13_000, Rice: 500 });
  await recomputeOnHand();
  assert.deepEqual(await onHand(), after);
});

test("200 items and 300 sales: every sale is read once for the whole file", async () => {
  const names = Array.from({ length: 200 }, (_, index) => `Item number ${index}`);
  for (const name of names) await addItem(name);
  for (let index = 0; index < 300; index += 1) await sell(names[index % 200], 1);
  let reads = 0;
  const { transactions } = currentShopDatabase();
  const count = (record) => { reads += 1; return record; };
  transactions.hook("reading", count);
  try {
    const result = await uploadStock(names.map((name) => `${name},5,4.10,6`));
    assert.deepEqual([result.ok, result.arrived, result.changed], [true, 200, 200]);
  } finally {
    transactions.hook("reading").unsubscribe(count);
  }
  assert.equal(reads, 300);
  assert.deepEqual([(await itemNamed(names[0])).onHandMilli, (await itemNamed(names[150])).onHandMilli], [13_000, 14_000]);
});

test("profit, batches and on hand are those of the same delivery typed in Stock arrived", async () => {
  const start = Date.now() - 5 * HOUR;
  const batches = [];
  for (const way of ["typed", "uploaded"]) {
    if (way === "uploaded") await openAnotherShop();
    const items = {};
    for (const name of ["Milo", "Bread"]) items[name] = await addItem(name, { count: 5 });
    if (way === "typed") {
      await recordStockArrived({
        arrivedAt: arrivedAtOf(dayText(2)), now: start,
        lines: [
          { productId: items.Milo.id, quantityMilli: 10_000, unitCostPesewas: 450 },
          { productId: items.Bread.id, quantityMilli: 4000, unitCostPesewas: null },
          { productId: items.Milo.id, quantityMilli: 3000, unitCostPesewas: 470, newPricePesewas: 700 }
        ]
      });
    } else {
      assert.equal((await uploadStock(["Milo,10,4.50,", "Bread,4,,", "Milo,3,4.70,7"], { arrivedOn: dayText(2), now: start })).ok, true);
    }
    await sell("Milo", 12);
    await sell("Bread", 6);
    const figures = await loadStockBatches({ withCost: true });
    batches.push(["Milo", "Bread"].map((name) => {
      const { batches: list, ...rest } = figures.get(items[name].id);
      return JSON.parse(JSON.stringify([rest, list], (key, value) => (/id$|At$|Id$|^time$/.test(key) ? undefined : value)));
    }));
    batches.at(-1).push((await db.products.toArray()).map(({ onHandMilli, defaultPricePesewas, cost_price_pesewas }) => [onHandMilli, defaultPricePesewas, cost_price_pesewas]));
  }
  assert.deepEqual(batches[1], batches[0]);
  assert.ok(JSON.stringify(batches[0]).includes("450"), "the figures hold the costs");
});

test("without set_costs the arrival is saved without any cost, and the result says so", async () => {
  await addItem("Milo");
  await without(shopId, "set_costs");
  const result = await uploadStock(["Milo,10,4.50,6"]);
  assert.deepEqual([result.ok, result.notes], [true, [{ code: "costs_left_out", rows: [2] }]]);
  const milo = await itemNamed("Milo");
  assert.deepEqual([milo.cost_price_pesewas, milo.defaultPricePesewas, milo.onHandMilli], [400, 600, 20_000]);
  assert.equal("unitCostPesewas" in (await eventsOf("Milo")).at(-1), false);
});

test("a row the person left out does not arrive: no event, no cost, no price; an unknown row is refused", async (t) => {
  for (const name of ["Milo", "Bread"]) await addItem(name);
  const milo = await itemNamed("Milo");
  const read = await readRows("stock", ["Milo,10,40,7", "Bread,5,4.10,"]);
  const save = (leftOut) => saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), ticked: [{ row: 2, field: "price" }], leftOut });
  await assertNothingSaved(() => save([2, 3]), { code: "nothing_to_save" });
  const result = await save([2]);
  assert.deepEqual([result.ok, result.arrived, result.changed], [true, 1, 1]);
  assert.deepEqual([await itemNamed("Milo"), (await eventsOf("Milo")).length], [milo, 1]);
  assert.deepEqual([(await itemNamed("Bread")).cost_price_pesewas, (await itemNamed("Bread")).onHandMilli], [410, 15_000]);
  t.mock.method(console, "error", () => {});
  await assertNothingSaved(() => save([9]), { code: "save_failed" });
});

test("rows that are not found, not counted or fit two items are not saved", async () => {
  await addItem("Milo");
  await createProduct({ name: "Oil", pricePesewas: 500 });
  const result = await uploadStock(["Milo,10,,", "Oil,5,,", "Gari,3,,"]);
  assert.deepEqual([result.ok, result.arrived], [true, 1]);
  await assertNothingSaved(() => uploadStock(["Gari,3,,"]), { code: "nothing_to_save" });
});
