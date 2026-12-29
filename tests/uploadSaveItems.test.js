import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { addThing } from "../src/db/envelope.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { closeShop } from "../src/db/shops.js";
import { recordStockIn } from "../src/db/stock.js";
import { allTicks, assertNothingSaved, comparable, freshUploadShop, itemNamed, openAnotherShop, readRows, uploadItems, without } from "./helpers/uploadShop.js";
import { createId } from "../src/lib/ids.js";
import { loadOldValues } from "../src/upload/oldValues.js";
import { saveItemsUpload } from "../src/upload/saveUpload.js";

// Upload run 2, ITEM 1: the rows of an items file in the database.

let shopId;
beforeEach(async () => { shopId = await freshUploadShop(); });
after(() => closeShop());

const eventsOf = (productId) => db.stockEvents.where("productId").equals(productId).toArray();
const counting = (unit, countedQuantityMilli, lowStockAtMilli = null) => ({ trackStock: true, unit, lowStockAtMilli, countedQuantityMilli });

// row of the file, what the form sends for the same item
const NEW_ITEMS = [
  ["everything", 'Milo tin,"1,250.50",900.25,12,pcs,3', { pricePesewas: 125_050, costPricePesewas: 90_025, stock: counting("piece", 12_000, 3000) }],
  ["weighed", "Milo tin,20,15,2.5,kg,0.5", { pricePesewas: 2000, costPricePesewas: 1500, stock: counting("kg", 2500, 500) }],
  ["a name alone", "Milo tin,,,,,", { pricePesewas: null, costPricePesewas: null }],
  ["not counted", "Milo tin,5,4,,,", { pricePesewas: 500, costPricePesewas: 400 }],
  ["counted with none", "Milo tin,5,4,0,,", { pricePesewas: 500, costPricePesewas: 400, stock: counting("piece", 0) }],
  ["counted without a cost", "Milo tin,5,,7,,", { pricePesewas: 500, costPricePesewas: null, stock: counting("piece", 7000) }],
  ["a cost of 0", "Milo tin,5,0,7,,", { pricePesewas: 500, costPricePesewas: 0, stock: counting("piece", 7000) }]
];

for (const [what, row, input] of NEW_ITEMS) {
  test(`a new item is the item the form saves, field by field: ${what}`, async () => {
    const typed = await createProduct({ name: "Milo tin", ...input });
    const typedEvents = await eventsOf(typed.id);
    const typedRows = (await db.outbox.toArray()).filter(({ table }) => table !== "shop");
    await openAnotherShop();
    const result = await uploadItems([row]);
    assert.deepEqual([result.ok, result.created, result.changed, result.arrived, result.notes], [true, 1, 0, 0, []]);

    const uploaded = await itemNamed("Milo tin");
    // Each shop has its own id and actor; the phone is the same.
    const same = (record) => ({ ...record, shopId: "", ...(record.actorId && { actorId: "" }) });
    assert.deepEqual(same(comparable(uploaded, { uploaded: true })), same(comparable(typed)));
    const events = await eventsOf(uploaded.id);
    assert.deepEqual(events.map((event) => same(comparable(event, { uploaded: true }))), typedEvents.map((event) => same(comparable(event))));
    for (const { uploadId, uploadFingerprint } of [uploaded, ...events]) assert.deepEqual([uploadId, uploadFingerprint.length], [result.uploadId, 16]);

    const rows = (await db.outbox.toArray()).filter(({ table }) => table !== "shop");
    const plain = ({ table, kind, fields = [], tries, lastError, pushPriority }) =>
      ({ table, kind, fields: fields.filter((field) => !field.startsWith("upload")).sort(), tries, lastError, pushPriority });
    assert.deepEqual(rows.map(plain), typedRows.map(plain));
  });
}

test("a unit without a quantity is kept on an item that is not counted", async () => {
  await uploadItems(["Rice,5,4,,kg,"]);
  const rice = await itemNamed("Rice");
  assert.deepEqual([rice.unit, rice.trackStock, rice.onHandMilli, await db.stockEvents.count()], ["kg", false, undefined, 0]);
});

test("of an existing item only the ticked changes are saved, each with its own time; everything else stays", async () => {
  const milo = await createProduct({ name: "Milo", pricePesewas: 500, costPricePesewas: 400, stock: counting("piece", 9000, 2000) });
  const level = { id: "level-1", productId: milo.id, priceLevelId: "wholesale", pricePesewas: 450 };
  await addThing(db.itemPrices, level);
  const before = await itemNamed("Milo");
  const eventsBefore = await eventsOf(milo.id);
  const levelBefore = await db.itemPrices.toArray();
  await db.outbox.clear();

  const read = await readRows("items", ["milo,6,4.50,77,kg,3"]);
  const now = Date.now() + 5000;
  const result = await saveItemsUpload({ read, uploadId: "upload-1", ticked: [{ row: 2, field: "price" }, { row: 2, field: "warning" }], now });
  assert.deepEqual([result.ok, result.created, result.changed, result.savedAt], [true, 0, 1, now]);

  const clock = { t: now, d: before.deviceId };
  assert.deepEqual(await itemNamed("Milo"), {
    ...before, defaultPricePesewas: 600, lowStockAtMilli: 3000, updatedAt: now, uploadId: "upload-1", uploadFingerprint: read.fingerprint,
    fieldClock: { ...before.fieldClock, defaultPricePesewas: clock, lowStockAtMilli: clock, uploadId: clock, uploadFingerprint: clock }
  }, "not the cost, the unit, the quantity or the name");
  assert.deepEqual(await eventsOf(milo.id), eventsBefore);
  assert.deepEqual(await db.itemPrices.toArray(), levelBefore);
  const [row, ...more] = await db.outbox.toArray();
  assert.deepEqual([row.fields.sort(), more], [["defaultPricePesewas", "lowStockAtMilli", "uploadFingerprint", "uploadId"], []]);
});

test("a changed price and cost give the item the form gives", async () => {
  for (const price of [["Milo", 500, 400], ["Bread", 500, 400]]) {
    await createProduct({ name: price[0], pricePesewas: price[1], costPricePesewas: price[2] });
  }
  await updateProduct((await itemNamed("Bread")).id, { name: "Bread", pricePesewas: 700, costPricePesewas: 450 });
  await uploadItems(["Milo,7,4.50,,,"]);
  const [milo, bread] = [await itemNamed("Milo"), await itemNamed("Bread")];
  assert.deepEqual({ ...comparable(milo, { uploaded: true }), name: "" }, { ...comparable(bread), name: "" });
});

test("rows with a problem and rows that change nothing are not saved; without anything to save there is a code", async () => {
  await createProduct({ name: "Milo", pricePesewas: 500 });
  const result = await uploadItems(["Milo,5,,,,", "Bread,-1,,,,", "Gari,3,,,,"]);
  assert.deepEqual([result.created, result.changed, (await db.products.toArray()).map(({ name }) => name).sort()], [1, 0, ["Gari", "Milo"]]);
  assert.equal((await itemNamed("Milo")).uploadId, undefined);
  await assertNothingSaved(() => uploadItems(["Milo,5,,,,"]), { code: "nothing_to_save" });
  const read = await readRows("items", ["Milo,6,,,,"]);
  await assertNothingSaved(() => saveItemsUpload({ read, uploadId: createId() }), { code: "nothing_to_save" });
});

test("500 new items: the items are read once and no sale at all", async () => {
  const database = currentShopDatabase();
  const reads = [];
  const { toArray } = database.products;
  database.products.toArray = (...args) => { reads.push("items"); return toArray.apply(database.products, args); };
  for (const method of ["toCollection", "where", "toArray", "filter"]) database.transactions[method] = () => { throw new Error("a sale was read"); };
  try {
    const read = await readRows("items", Array.from({ length: 500 }, (_, index) => `Item number ${index},5,4,${index},pcs,2`));
    reads.length = 0;
    const result = await saveItemsUpload({ read, uploadId: createId() });
    assert.deepEqual([result.ok, result.created, reads], [true, 500, ["items"]]);
    assert.deepEqual([await database.products.count(), await database.stockEvents.count()], [500, 499]);
  } finally {
    delete database.products.toArray;
    for (const method of ["toCollection", "where", "toArray", "filter"]) delete database.transactions[method];
  }
});

test("without set_costs the costs are left out, as the form does, and the result says so", async () => {
  await createProduct({ name: "Milo", pricePesewas: 500, costPricePesewas: 400 });
  await without(shopId, "set_costs");
  const result = await uploadItems(["Milo,6,4.50,,,", "Bread,5,4,7,,", "Gari,5,,7,,"]);
  assert.deepEqual([result.ok, result.created, result.changed, result.notes], [true, 2, 1, [{ code: "costs_left_out", rows: [2, 3] }]]);
  const [milo, bread] = [await itemNamed("Milo"), await itemNamed("Bread")];
  assert.deepEqual([milo.defaultPricePesewas, milo.cost_price_pesewas], [600, 400]);
  assert.equal("cost_price_pesewas" in bread, false);
  assert.equal("unitCostPesewas" in (await eventsOf(bread.id))[0], false);
  await assertNothingSaved(() => uploadItems(["Milo,,4.50,,,"]), { code: "nothing_to_save" });
});

test("the opening count gets its place in the record: on hand is right after a sale and a delivery", async () => {
  await uploadItems(["Milo,5,4,12,,"]);
  const milo = await itemNamed("Milo");
  await recordStockIn({ productId: milo.id, quantityMilli: 3000 });
  assert.equal((await itemNamed("Milo")).onHandMilli, 15_000);
});

test("a row the person left out writes nothing at all: no item, no event, no old values, no cost note", async () => {
  await createProduct({ name: "Milo", pricePesewas: 500, costPricePesewas: 400 });
  const milo = await itemNamed("Milo");
  await db.outbox.clear();
  const read = await readRows("items", ["Milo,6,,,,", "Bread,3,4,7,,", "Gari,5,,2,,"]);
  const result = await saveItemsUpload({ read, uploadId: createId(), ticked: allTicks(read), leftOut: [3, 2] });
  assert.deepEqual([result.ok, result.created, result.changed, result.notes], [true, 1, 0, []], "a left-out row is not ticked either");
  assert.deepEqual([await itemNamed("Milo"), await itemNamed("Bread")], [milo, undefined]);
  const gari = await itemNamed("Gari");
  assert.deepEqual((await db.stockEvents.toArray()).map(({ productId }) => productId), [gari.id]);
  const waiting = (await db.outbox.toArray()).filter(({ table }) => table === "products" || table === "stockEvents");
  assert.deepEqual(waiting.map(({ table }) => table).sort(), ["products", "stockEvents"], "Gari and its count, nothing else");
  const [kept] = await loadOldValues();
  assert.equal(JSON.stringify(kept).includes(milo.id), false);
  assert.ok(JSON.stringify(kept).includes(gari.id));
  await without(shopId, "set_costs");
  const costs = await readRows("items", ["Soap,3,2,,,", "Tea,3,2,,,"]);
  assert.deepEqual((await saveItemsUpload({ read: costs, uploadId: createId(), leftOut: [2] })).notes, [{ code: "costs_left_out", rows: [3] }]);
});

test("all rows left out is nothing to save; a row the file does not have is refused; another choice is another save", async (t) => {
  const read = await readRows("items", ["Milo,6,,,,", "Bread,5,,,,"]);
  await assertNothingSaved(() => saveItemsUpload({ read, uploadId: createId(), leftOut: [2, 3] }), { code: "nothing_to_save" });
  const uploadId = createId();
  assert.equal((await saveItemsUpload({ read, uploadId, leftOut: [2] })).created, 1);
  t.mock.method(console, "error", () => {});
  await assertNothingSaved(() => saveItemsUpload({ read, uploadId: createId(), leftOut: [2, 9] }), { code: "save_failed" });
  assert.equal((await saveItemsUpload({ read, uploadId, leftOut: [2] })).uploadId, uploadId, "the same try gives the same answer");
  await assertNothingSaved(() => saveItemsUpload({ read, uploadId, leftOut: [] }), { code: "upload_id_used" });
});

test("a tick on a change that the file does not have saves nothing", async (t) => {
  await createProduct({ name: "Milo", pricePesewas: 500 });
  const read = await readRows("items", ["Milo,6,,,,", "Bread,5,,,,"]);
  assert.deepEqual(allTicks(read), [{ row: 2, field: "price" }]);
  t.mock.method(console, "error", () => {});
  for (const ticked of [[{ row: 2, field: "cost" }], [{ row: 3, field: "price" }], [{ row: 9, field: "price" }], [{ row: 2, field: "quantity" }]]) {
    await assertNothingSaved(() => saveItemsUpload({ read, uploadId: createId(), ticked }), { code: "save_failed" });
  }
});
