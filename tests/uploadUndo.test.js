import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { createProduct, removeProduct, updateProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { closeShop } from "../src/db/shops.js";
import { correctDeliveryLine, recordStockAdjust, recordStockArrived, recordStockCount, setTrackStock } from "../src/db/stock.js";
import { loadStockNow } from "../src/db/stockBatches.js";
import { createId } from "../src/lib/ids.js";
import { lastUpload } from "../src/upload/oldValues.js";
import { askUndo, undoUpload } from "../src/upload/undoUpload.js";
import { saleLine } from "./helpers/builders.js";
import { assertNothingSaved, freshUploadShop, itemNamed, openAnotherShop, readRows, uploadItems, uploadStock, wholeShop, without } from "./helpers/uploadShop.js";
import { saveItemsUpload, saveStockUpload } from "../src/upload/saveUpload.js";

// Upload run 5, ITEMS 2 to 4 (rules_global.upload_undo): what goes back, what stays, and the file afterwards.

let shopId;
beforeEach(async () => { shopId = await freshUploadShop(); });
after(() => closeShop());

// Everything before the upload is older, and everything after it later, than the upload itself.
const EARLIER = Date.now() - 7_200_000;
const UPLOADED = Date.now() - 3_600_000;
async function addItem(name, { price = 500, cost = 400, count = 10, warning = null } = {}) {
  const { id } = await createProduct({
    name, pricePesewas: price, costPricePesewas: cost, stock: { trackStock: true, unit: "piece", lowStockAtMilli: warning, countedQuantityMilli: count * 1000 }
  });
  // Its first count is older than the upload too.
  await db.stockEvents.where("productId").equals(id).modify({ createdAt: EARLIER - 1000 });
}
const items = (rows, now = UPLOADED) => uploadItems(rows, { now });
const stock = (rows, now = UPLOADED) => uploadStock(rows, { now });
const sell = async (name, quantity, now = Date.now()) => {
  const { id } = (await db.products.toArray()).find((item) => item.name === name && !item.deletedAt);
  return recordCashSale({ amountPesewas: quantity * 500, saleItems: [saleLine({ productId: id, name, quantity, unitPricePesewas: 500 })], now });
};
const change = async (name, changes) => {
  const item = await itemNamed(name);
  return updateProduct(item.id, { name, pricePesewas: item.defaultPricePesewas, ...changes });
};
const numbers = async ({ uploadId }) => {
  const { ok, goBack, stay, problem } = await askUndo({ uploadId });
  return ok ? [goBack, stay] : problem;
};
const undo = async ({ uploadId }, options = {}) => undoUpload({ question: await askUndo({ uploadId }), attemptId: createId(), ...options });
const undone = async (upload, goBack, stay = 0) => {
  assert.deepEqual(await undo(upload), { ok: true, uploadId: upload.uploadId, goBack, stay });
};
const linesOf = async (name) => (await db.stockEvents.where("productId").equals((await itemNamed(name)).id).toArray()).filter(({ kind }) => kind === "in");

// The shop as every screen reads it: the items, their stock, what each delivery has left, cost and profit.
const VALUES = ["name", "defaultPricePesewas", "cost_price_pesewas", "lowStockAtMilli", "onHandMilli", "unit", "trackStock", "uploadId", "uploadFingerprint"];
async function shopNow() {
  const { products, items: figures, lastSaleAt } = await loadStockNow({ withCost: true, now: UPLOADED });
  return products.map((item) => [Object.fromEntries(VALUES.map((field) => [field, item[field] ?? null])), figures.get(item.id), lastSaleAt.get(item.id)])
    .sort(([left], [right]) => left.name.localeCompare(right.name));
}

test("undo without a sale: the shop is exactly as before, items file and stock file", async () => {
  for (const name of ["Milo", "Rice"]) await addItem(name, { warning: 2000 });
  await sell("Milo", 3, EARLIER);
  const before = await shopNow();
  const first = await items(["Milo,6,4.50,,,3", "Rice,5,4.10,,,", "Bread,5,4,7,,", "Gari,3,,,,"]);
  assert.notDeepEqual(await shopNow(), before);
  assert.deepEqual(await numbers(first), [4, 0]);
  await undone(first, 4);
  assert.deepEqual(await shopNow(), before);

  const second = await stock(["Milo,5,4.80,7", "Rice,2,,", "Milo,1,4.90,"]);
  assert.notDeepEqual(await shopNow(), before);
  assert.deepEqual(await numbers(second), [2, 0], "an item in two rows counts once");
  await undone(second, 2);
  assert.deepEqual(await shopNow(), before);
});

test("nothing is erased: a deleted item keeps its record and its count, a delivery line gets an opposite event", async () => {
  await addItem("Milo");
  const first = await items(["Bread,5,4,7,,"]);
  const events = await db.stockEvents.toArray();
  await undone(first, 1);
  assert.deepEqual(await db.stockEvents.toArray(), events);
  const bread = await itemNamed("Bread");
  assert.deepEqual([typeof bread.deletedAt, bread.uploadId, bread.uploadFingerprint], ["number", first.uploadId, null]);

  const second = await stock(["Milo,5,4.80,"]);
  const [line] = await linesOf("Milo");
  await undone(second, 1);
  const [kept, opposite, ...more] = await linesOf("Milo");
  assert.deepEqual([kept, more], [line, []]);
  assert.deepEqual([opposite.reversalOf, opposite.signedQuantityMilli, opposite.kind, opposite.uploadId, opposite.uploadFingerprint], [line.id, -5000, "in", second.uploadId, undefined]);
  // Sent like every other change.
  const waiting = (await db.outbox.toArray()).filter(({ recordId }) => [opposite.id, bread.id, (line.productId)].includes(recordId));
  assert.deepEqual(waiting.filter(({ kind }) => kind === "event").map(({ recordId }) => recordId), [opposite.id]);
  assert.deepEqual(waiting.filter(({ recordId }) => recordId === bread.id).at(-1).fields.sort(), ["deletedAt", "uploadFingerprint"]);
});

const NEW_ITEM_SINCE = [
  ["sold", async () => { await sell("Bread", 1); }],
  ["counted", async () => { await recordStockCount({ productId: (await itemNamed("Bread")).id, countedQuantityMilli: 6000 }); }],
  ["goods arrived", async () => { await recordStockArrived({ lines: [{ productId: (await itemNamed("Bread")).id, quantityMilli: 1000 }] }); }],
  ["another price", async () => { await change("Bread", { pricePesewas: 600 }); }],
  ["another name", async () => { await updateProduct((await itemNamed("Bread")).id, { name: "Bread loaf", pricePesewas: 500 }); }],
  ["counting switched off", async () => { await setTrackStock((await itemNamed("Bread")).id, false); }],
  ["a price at a level", async () => {
    await db.itemPrices.add({ id: createId(), productId: (await itemNamed("Bread")).id, priceLevelId: "level", pricePesewas: 450, deletedAt: null });
  }],
  ["deleted by hand", async () => { await removeProduct((await itemNamed("Bread")).id); }]
];
for (const [what, since] of NEW_ITEM_SINCE) {
  test(`a new item stays when since the upload: ${what}; the others go`, async () => {
    const upload = await items(["Bread,5,4,7,,", "Gari,3,,,,"]);
    await since();
    const { id } = (await itemNamed("Bread")) ?? (await itemNamed("Bread loaf"));
    const bread = await db.products.get(id);
    assert.deepEqual(await numbers(upload), [1, 1]);
    await undone(upload, 1, 1);
    assert.deepEqual(await db.products.get(id), bread);
    assert.ok((await itemNamed("Gari")).deletedAt);
  });
}

test("a new item goes when its sale was undone, or its price was changed and put back", async () => {
  const upload = await items(["Bread,5,4,7,,"]);
  await undoCashSale((await sell("Bread", 1)).id, { from: "strip" });
  await change("Bread", { pricePesewas: 600 });
  assert.deepEqual(await numbers(upload), [0, 1]);
  await change("Bread", { pricePesewas: 500 });
  await undone(upload, 1);
});

test("a changed item: each value goes back only when the uploaded one is still there; a sale does not stop it", async () => {
  for (const name of ["Milo", "Rice", "Salt"]) await addItem(name, { warning: 2000 });
  const upload = await items(["Milo,6,4.50,,,3", "Rice,6,,,,", "Salt,6,,,,"]);
  await sell("Milo", 1);
  await change("Milo", { pricePesewas: 700 });
  await change("Rice", { pricePesewas: 700 });
  assert.deepEqual(await numbers(upload), [2, 1]);
  await undone(upload, 2, 1);
  const [milo, rice, salt] = [await itemNamed("Milo"), await itemNamed("Rice"), await itemNamed("Salt")];
  assert.deepEqual([milo.defaultPricePesewas, milo.cost_price_pesewas, milo.lowStockAtMilli, milo.onHandMilli], [700, 400, 2000, 9000]);
  assert.deepEqual([rice.defaultPricePesewas, salt.defaultPricePesewas], [700, 500]);
  // Partly undone: the file still says that it was uploaded.
  assert.deepEqual([milo.uploadId, rice.uploadId, salt.uploadId ?? null], [upload.uploadId, upload.uploadId, null]);
  const [sale] = await db.transactions.toArray();
  assert.equal(JSON.parse(sale.items_json)[0].cost_at_sale_pesewas, 450, "a past sale keeps its cost");
});

test("stock: sold since does not stop it while enough is left; too little left does", async () => {
  await addItem("Milo", { count: 2 });
  await addItem("Rice", { count: 2 });
  const upload = await stock(["Milo,10,4.80,", "Rice,10,,"]);
  await sell("Milo", 2);
  await sell("Rice", 3);
  assert.deepEqual(await numbers(upload), [1, 1]);
  await undone(upload, 1, 1);
  const [milo, rice] = [await itemNamed("Milo"), await itemNamed("Rice")];
  assert.deepEqual([milo.onHandMilli, milo.cost_price_pesewas, rice.onHandMilli], [0, 400, 9000]);
  assert.equal((await linesOf("Rice")).length, 1);
});

const LINE_SINCE = [
  ["counted", async ({ id }) => recordStockCount({ productId: id, countedQuantityMilli: 15_000 })],
  ["some damaged", async ({ id }) => recordStockAdjust({ productId: id, signedQuantityMilli: -1000, reason: "damaged" })],
  ["its line corrected", async () => correctDeliveryLine({ stockEventId: (await linesOf("Milo"))[0].id, quantityMilli: 4000 })],
  ["not counted any more", async ({ id }) => setTrackStock(id, false)],
  ["deleted", async ({ id }) => removeProduct(id)]
];
for (const [what, since] of LINE_SINCE) {
  test(`goods stay with their cost and price when since the upload: ${what}`, async () => {
    for (const name of ["Milo", "Rice"]) await addItem(name);
    const upload = await stock(["Milo,5,4.80,7", "Rice,5,4.80,7"]);
    await since(await itemNamed("Milo"));
    const milo = await itemNamed("Milo");
    const lines = await linesOf("Milo");
    assert.deepEqual(await numbers(upload), [1, 1]);
    await undone(upload, 1, 1);
    assert.deepEqual([await itemNamed("Milo"), await linesOf("Milo")], [milo, lines]);
    assert.equal((await itemNamed("Rice")).cost_price_pesewas, 400);
  });
}

test("a count of before the upload, and of another item, stops nothing", async () => {
  for (const name of ["Milo", "Rice"]) await addItem(name);
  await recordStockCount({ productId: (await itemNamed("Milo")).id, countedQuantityMilli: 4000, now: EARLIER });
  const upload = await stock(["Milo,5,,"]);
  await recordStockCount({ productId: (await itemNamed("Rice")).id, countedQuantityMilli: 4000 });
  await undone(upload, 1);
});

test("an item in two rows: one line corrected, the other goes back; too little for both, and both stay", async () => {
  for (const name of ["Milo", "Rice"]) await addItem(name, { count: 1 });
  const upload = await stock(["Milo,5,,", "Milo,3,,", "Rice,5,,", "Rice,3,,"]);
  const five = (await linesOf("Milo")).find(({ signedQuantityMilli }) => signedQuantityMilli === 5000);
  await correctDeliveryLine({ stockEventId: five.id, quantityMilli: 0 });
  await sell("Rice", 2);
  assert.deepEqual(await numbers(upload), [1, 1]);
  await undone(upload, 1, 1);
  assert.deepEqual([(await itemNamed("Milo")).onHandMilli, (await itemNamed("Rice")).onHandMilli], [1000, 7000]);
});

test("the cost stays when a later delivery brought one, and goes back when that delivery was taken back", async () => {
  await addItem("Milo");
  const upload = await stock(["Milo,5,4.80,7"]);
  const { id } = await itemNamed("Milo");
  const [later] = await recordStockArrived({ lines: [{ productId: id, quantityMilli: 2000, unitCostPesewas: 480 }] });
  await undone(upload, 1);
  let milo = await itemNamed("Milo");
  assert.deepEqual([milo.onHandMilli, milo.cost_price_pesewas, milo.defaultPricePesewas], [12_000, 480, 500]);

  await correctDeliveryLine({ stockEventId: later.id, quantityMilli: 0 });
  const second = await stock(["Milo,5,4.90,"], UPLOADED + 1000);
  const [again] = await recordStockArrived({ lines: [{ productId: id, quantityMilli: 2000, unitCostPesewas: 490 }] });
  await correctDeliveryLine({ stockEventId: again.id, quantityMilli: 0 });
  await undone(second, 1);
  milo = await itemNamed("Milo");
  assert.deepEqual([milo.onHandMilli, milo.cost_price_pesewas], [10_000, 480]);
});

test("a corrected older delivery is no later one", async () => {
  await addItem("Milo");
  const { id } = await itemNamed("Milo");
  const [older] = await recordStockArrived({ lines: [{ productId: id, quantityMilli: 2000, unitCostPesewas: 410 }], now: EARLIER });
  const upload = await stock(["Milo,5,4.80,"]);
  await correctDeliveryLine({ stockEventId: older.id, quantityMilli: 1000, unitCostPesewas: 410 });
  await undone(upload, 1);
  assert.deepEqual([(await itemNamed("Milo")).cost_price_pesewas, (await itemNamed("Milo")).onHandMilli], [410, 11_000]);
});

test("the check is made again inside: when the numbers are no longer true nothing is undone, and the new ones come", async () => {
  const upload = await items(["Bread,5,4,7,,", "Gari,3,,,,"]);
  const question = await askUndo(upload);
  await sell("Bread", 1);
  await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), { code: "undo_other_numbers", goBack: 1, stay: 1 });
  const { ok } = await undoUpload({ question: { ...question, goBack: 1, stay: 1 }, attemptId: createId() });
  assert.equal(ok, true);
});

test("nothing can go back: the numbers say so, and nothing is written", async () => {
  const upload = await items(["Bread,5,4,7,,"]);
  await sell("Bread", 1);
  const question = await askUndo(upload);
  assert.deepEqual([question.goBack, question.stay], [0, 1]);
  await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), { code: "undo_other_numbers", goBack: 0, stay: 1 });
});

test("a double tap undoes once, a second question finds nothing", async () => {
  await addItem("Milo");
  const upload = await stock(["Milo,5,,"]);
  const question = await askUndo(upload);
  const attemptId = createId();
  const answers = await Promise.all([1, 2].map(() => undoUpload({ question, attemptId })));
  assert.deepEqual(answers.map(({ ok }) => ok), [true, true]);
  assert.equal((await linesOf("Milo")).length, 2);
  await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), { code: "undo_gone" });
  assert.deepEqual(await askUndo(upload), { ok: false, problem: { code: "undo_gone" } });
});

test("two uploads one after the other, undone one after the other: the shop as before the first", async () => {
  await addItem("Milo", { warning: 2000 });
  const before = await shopNow();
  const first = await items(["Milo,6,4.50,,,3", "Bread,5,4,7,,"]);
  const second = await items(["Milo,7,,,,", "Bread,6,4.20,,,"], UPLOADED + 1000);
  const third = await stock(["Milo,5,4.80,8"], UPLOADED + 2000);
  assert.deepEqual([(await lastUpload("items")).uploadId, (await lastUpload("stock")).uploadId], [second.uploadId, third.uploadId]);
  await undone(third, 1);
  assert.equal(await lastUpload("stock"), null);
  await undone(second, 2);
  assert.deepEqual([(await itemNamed("Milo")).uploadId, (await itemNamed("Bread")).defaultPricePesewas], [first.uploadId, 500]);
  assert.equal((await lastUpload("items")).uploadId, first.uploadId);
  await undone(first, 2);
  assert.equal(await lastUpload("items"), null);
  assert.deepEqual(await shopNow(), before);
});

test("the card: the last upload of its kind with the number of SAVED, and never a price or a cost", async () => {
  await addItem("Milo");
  assert.equal(await lastUpload("items"), null);
  const first = await items(["Milo,6,,,,", "Bread,5,4,7,,", "Gari,3,,,,"]);
  const second = await stock(["Milo,5,4.80,", "Milo,1,,"]);
  assert.deepEqual(await lastUpload("items"), { uploadId: first.uploadId, savedAt: UPLOADED, saved: 3, needs: ["edit_items", "delete_records", "count_stock"] });
  assert.deepEqual(await lastUpload("stock"), { uploadId: second.uploadId, savedAt: UPLOADED, saved: 2, needs: ["edit_items", "receive_stock", "correct_debts"] });
});

test("rights: each one that is missing refuses; without set_costs all but the cost goes back", async () => {
  await addItem("Milo");
  const first = await items(["Milo,6,4.50,,,", "Bread,5,,7,,"]);
  const second = await stock(["Milo,5,,"]);
  for (const [upload, ...needs] of [[first, "edit_items", "delete_records", "count_stock"], [second, "edit_items", "receive_stock", "correct_debts"]]) {
    const question = await askUndo(upload);
    for (const name of needs) {
      await without(shopId, name);
      const problem = { code: "not_allowed", needs: name };
      assert.deepEqual(await askUndo(upload), { ok: false, problem });
      await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), problem);
      await without(shopId);
    }
  }
  await without(shopId, "set_costs");
  await undone(first, 2);
  const milo = await itemNamed("Milo");
  assert.deepEqual([milo.defaultPricePesewas, milo.cost_price_pesewas, milo.uploadId], [500, 450, first.uploadId]);
});

test("another shop: its own card, and the question of the first shop undoes nothing in it", async () => {
  const upload = await items(["Bread,5,4,7,,"]);
  const question = await askUndo(upload);
  await openAnotherShop("Market");
  assert.equal(await lastUpload("items"), null);
  await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), { code: "other_shop" });
});

test("a clock that went back: the undo is still later than the upload, so it wins on every phone", async () => {
  await addItem("Milo");
  const upload = await items(["Milo,6,,,,", "Bread,5,4,7,,"], Date.now());
  assert.equal((await undo(upload, { now: upload.savedAt - 60_000 })).ok, true);
  assert.equal((await itemNamed("Milo")).fieldClock.defaultPricePesewas.t, upload.savedAt + 1);
  assert.equal((await itemNamed("Bread")).deletedAt, upload.savedAt + 1);
});

// The same file again, as the screen saves it.
async function again(kind, rows) {
  const read = await readRows(kind, rows);
  const save = kind === "items" ? saveItemsUpload : saveStockUpload;
  const today = new Date();
  const arrivedOn = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const answer = await save({ read, uploadId: createId(), ...(kind === "stock" && { arrivedOn }) });
  return answer.ok || answer.problem;
}

test("the same file again: not uploaded before once it is completely undone; partly undone it was", async () => {
  await addItem("Milo");
  const itemRows = ["Bread,5,4,7,,", "Gari,3,,,,"];
  const stockRows = ["Milo,5,4.80,", "Milo,1,,"];
  await undone(await items(itemRows), 2);
  const second = await items(itemRows);
  await undone(await stock(stockRows), 1);
  const third = await stock(stockRows);

  await sell("Bread", 1);
  await undone(second, 1, 1);
  assert.deepEqual(await again("items", itemRows), { code: "same_file", uploadId: second.uploadId, savedAt: second.savedAt });

  const [, , line] = await linesOf("Milo");
  await correctDeliveryLine({ stockEventId: (await linesOf("Milo")).find((event) => event.uploadId === third.uploadId && !event.reversalOf).id, quantityMilli: 0 });
  assert.ok(line);
  await undone(third, 1);
  assert.deepEqual(await again("stock", stockRows), { code: "same_file", uploadId: third.uploadId, savedAt: third.savedAt });
});

test("a line corrected to 0 by hand is no undo: the file was uploaded before", async () => {
  await addItem("Milo");
  const upload = await stock(["Milo,5,,"]);
  await correctDeliveryLine({ stockEventId: (await linesOf("Milo"))[0].id, quantityMilli: 0 });
  assert.equal((await again("stock", ["Milo,5,,"])).code, "same_file");
  assert.deepEqual(await numbers(upload), [0, 1]);
});

test("an earlier upload that an undo brought back still says its own day", async () => {
  await addItem("Milo");
  const first = await items(["Milo,6,,,,"]);
  await undone(await items(["Milo,7,,,,"], UPLOADED + 1000), 1);
  assert.deepEqual(await again("items", ["Milo,6,,,,"]), { code: "same_file", uploadId: first.uploadId, savedAt: UPLOADED });
});

test("storage full or a fault while it writes: nothing is undone, and the card stays", async (t) => {
  await addItem("Milo");
  const upload = await stock(["Milo,5,4.80,"]);
  const question = await askUndo(upload);
  const table = Object.getPrototypeOf(currentShopDatabase().outbox);
  const real = table.bulkAdd;
  t.mock.method(console, "error", () => {});
  for (const [name, code] of [["QuotaExceededError", "storage_full"], ["DataError", "save_failed"]]) {
    table.bulkAdd = function bulkAdd(...given) {
      return this.name === "outbox" ? Promise.reject(Object.assign(new Error(name), { name })) : real.apply(this, given);
    };
    try {
      await assertNothingSaved(() => undoUpload({ question, attemptId: createId() }), { code });
    } finally {
      table.bulkAdd = real;
    }
  }
  assert.equal((await lastUpload("stock")).uploadId, upload.uploadId);
  assert.ok((await wholeShop()).settings.length);
});
