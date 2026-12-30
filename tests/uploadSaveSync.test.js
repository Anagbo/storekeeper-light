import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { onLocalSave } from "../src/sync/saveSignal.js";
import { eventToWire, thingToWire } from "../src/sync/wire.js";
import { recordCashSale } from "../src/db/sales.js";
import { saveItemsUpload, saveStockUpload } from "../src/upload/saveUpload.js";
import { askUndo, undoUpload } from "../src/upload/undoUpload.js";
import { saleLine } from "./helpers/builders.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { allTicks, assertNothingSaved, dayText, itemNamed, readRows } from "./helpers/uploadShop.js";

// Upload run 2, ITEM 3, sync both ways: two phones of the owner and the fake server.

const SHOP = "0193a8c0-0000-7000-8000-0000000000b1";
const NAMES = ["upload-sync-first", "upload-sync-second"];
let first;
let second;
let server;

beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  [first, second] = NAMES.map((name) => Object.assign(createShopDatabase(SHOP, { name }), { deviceId: `device-${name}` }));
  for (const database of [first, second]) await database.open();
  server = createFakeServer({ shops: [SHOP] });
  resetServerAwake();
});
afterEach(() => {
  setCurrentShopDatabase(null);
  for (const database of [first, second]) database.close();
});

async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

// What `from` saved is sent, and both phones pull.
async function sync(from) {
  while (await from.outbox.count()) assert.equal((await pushOnce(SHOP, { send: server.send, database: from })).error, undefined);
  for (const database of [first, second]) {
    assert.equal((await pullOnce(SHOP, { fetchPage: server.fetchPageAs("owner"), database })).error, undefined);
    assert.equal(await database.syncRejected.count(), 0);
  }
}

const upload = async (kind, rows, options = {}) => {
  const read = await readRows(kind, rows);
  const save = kind === "items" ? saveItemsUpload : saveStockUpload;
  return save({ read, uploadId: `upload-${rows[0]}`, arrivedOn: dayText(), ticked: allTicks(read, kind === "items" ? undefined : ["price"]), ...options });
};

const addMilo = () => createProduct({ name: "Milo", pricePesewas: 500, costPricePesewas: 400, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 10_000 } });

test("the two upload fields travel inside changes and payload, never beside them", async () => {
  await on(first, async () => {
    const { uploadId } = await upload("items", ["Milo,5,4,12,,"]);
    const milo = await itemNamed("Milo");
    const [event] = await first.stockEvents.toArray();
    for (const [wire, inner] of [[thingToWire("products", milo)[0], "changes"], [eventToWire("stockEvents", event), "payload"]]) {
      assert.deepEqual([wire[inner].uploadId, wire[inner].uploadFingerprint], [uploadId, milo.uploadFingerprint]);
      assert.equal("uploadId" in wire || "uploadFingerprint" in wire, false);
    }
  });
});

test("a round trip: the other phone has the same items, events and on hand", async () => {
  await on(first, addMilo);
  await sync(first);
  assert.equal((await on(first, () => upload("items", ["Milo,6,,,,", "Bread,5,4,7,,", "Rice,9,8,2.5,kg,1"]))).ok, true);
  assert.equal((await on(first, () => upload("stock", ["Milo,24,4.50,7", "Rice,1.5,,"], { now: Date.now() + 1000 }))).ok, true);
  await sync(first);
  const plain = async (database) => ({
    items: (await database.products.toArray()).sort((left, right) => left.name.localeCompare(right.name)),
    events: (await database.stockEvents.toArray()).sort((left, right) => left.id.localeCompare(right.id))
  });
  const [here, there] = [await plain(first), await plain(second)];
  assert.deepEqual(there, here);
  assert.deepEqual(here.items.map(({ name, onHandMilli, defaultPricePesewas, cost_price_pesewas }) => [name, onHandMilli, defaultPricePesewas, cost_price_pesewas]),
    [["Bread", 7000, 500, 400], ["Milo", 34_000, 700, 450], ["Rice", 4000, 900, 800]]);
  assert.equal(here.events.length, 5);
});

test("the same file on another phone, after a sync: a code with the date and the first upload's id", async () => {
  await on(first, addMilo);
  await sync(first);
  const savedAt = Date.now();
  const stock = await on(first, () => upload("stock", ["Milo,24,4,"], { now: savedAt }));
  const items = await on(first, () => upload("items", ["Milo,6,,,,", "Bread,5,,,,"], { now: savedAt }));
  await sync(first);
  await on(second, async () => {
    await assertNothingSaved(() => upload("stock", ["Milo,24,4,"], { uploadId: "from the second" }), { code: "same_file", uploadId: stock.uploadId, savedAt });
    await assertNothingSaved(() => upload("items", ["Milo,6,,,,", "Bread,5,,,,"], { uploadId: "from the second" }), { code: "same_file", uploadId: items.uploadId, savedAt });
    assert.equal((await upload("stock", ["Milo,24,4,"], { uploadId: "from the second", agreedUploadId: stock.uploadId })).ok, true);
  });
});

test("a sync that arrives between reading and saving: the list must be checked again", async () => {
  await on(first, addMilo);
  await sync(first);
  const read = await on(first, () => readRows("items", ["Milo,6,,,,"]));
  await on(second, async () => updateProduct((await itemNamed("Milo")).id, { name: "Milo", pricePesewas: 550 }));
  await sync(second);
  await on(first, () => assertNothingSaved(() => saveItemsUpload({ read, uploadId: "late", ticked: allTicks(read) }), { code: "check_again", rows: [2] }));
});

test("a price the upload set and a name another phone changed are both kept", async () => {
  await on(first, addMilo);
  await sync(first);
  await on(second, async () => updateProduct((await itemNamed("Milo")).id, { name: "Milo tin", pricePesewas: 500 }));
  await on(first, () => upload("items", ["Milo,6,,,,"], { now: Date.now() + 1000 }));
  await sync(first);
  await sync(second);
  for (const database of [first, second]) {
    const [{ name, defaultPricePesewas }] = await database.products.toArray();
    assert.deepEqual([name, defaultPricePesewas], ["Milo tin", 600]);
  }
});

// Upload run 5: the undo, on two phones.
const undo = async ({ uploadId }) => undoUpload({ question: await askUndo({ uploadId }), attemptId: `undo ${uploadId}` });
const plain = async (database) => (await database.products.toArray())
  .sort((left, right) => left.name.localeCompare(right.name))
  .map(({ name, deletedAt, defaultPricePesewas, cost_price_pesewas, onHandMilli }) => [name, Boolean(deletedAt), defaultPricePesewas, cost_price_pesewas, onHandMilli]);

test("an undone upload: the other phone has the old values, and there the file does not count as uploaded before either", async () => {
  await on(first, addMilo);
  await sync(first);
  const itemRows = ["Milo,6,4.50,,,", "Bread,5,4,7,,"];
  const [items, stock] = await on(first, async () => [await upload("items", itemRows), await upload("stock", ["Milo,24,4.80,"], { now: Date.now() + 1 })]);
  await sync(first);
  await on(first, async () => {
    assert.equal((await undo(stock)).ok, true);
    assert.equal((await undo(items)).ok, true);
  });
  await sync(first);
  assert.deepEqual(await plain(second), [["Bread", true, 500, 400, 7000], ["Milo", false, 500, 400, 10_000]]);
  assert.deepEqual(await plain(second), await plain(first));
  await on(second, async () => {
    assert.equal((await upload("items", itemRows, { uploadId: "from the second" })).ok, true);
    assert.equal((await upload("stock", ["Milo,24,4.80,"], { uploadId: "stock from the second" })).ok, true);
  });
});

test("the other phone sold uploaded goods before it heard of the undo: both phones show the same, and the sales stay", async () => {
  await on(first, addMilo);
  await sync(first);
  const [items, stock] = await on(first, async () => [await upload("items", ["Bread,5,4,7,,"]), await upload("stock", ["Milo,24,,"])]);
  await sync(first);
  await on(second, async () => {
    for (const [name, quantity] of [["Bread", 2], ["Milo", 12]]) {
      await recordCashSale({ amountPesewas: quantity * 500, saleItems: [saleLine({ productId: (await itemNamed(name)).id, name, quantity, unitPricePesewas: 500 })] });
    }
  });
  await on(first, async () => {
    for (const saved of [items, stock]) assert.deepEqual(await undo(saved), { ok: true, uploadId: saved.uploadId, goBack: 1, stay: 0 });
  });
  await sync(second);
  await sync(first);
  // Bread is deleted, its sale stays in the sales; Milo stands below zero, as with any late sale.
  assert.deepEqual(await plain(first), [["Bread", true, 500, 400, 5000], ["Milo", false, 500, 400, -2000]]);
  assert.deepEqual(await plain(second), await plain(first));
  for (const database of [first, second]) assert.deepEqual((await database.transactions.toArray()).map(({ amountPesewas }) => amountPesewas).sort(), [1000, 6000]);
});

test("500 rows give one save signal, so the header and the sync are told once", async () => {
  const signals = [];
  const stop = onLocalSave((change) => signals.push(change));
  const now = Date.now();
  try {
    await on(first, () => upload("items", Array.from({ length: 500 }, (_, index) => `Item number ${index},5,4,3,,`), { now }));
  } finally {
    stop();
  }
  assert.deepEqual(signals, [{ shopId: SHOP, createdAt: now, table: "products" }]);
  assert.equal(await first.outbox.count(), 1000);
});
