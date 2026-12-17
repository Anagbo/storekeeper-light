import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct, removeProduct, restoreProduct, updateProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";
import { saleLine } from "./helpers/builders.js";

// Data model 1H-1: removing an item is a tombstone (deletedAt), never a physical delete. A removed item
// leaves Sell and Items, keeps its id, its sales and its stock events, and comes back when restored.
// `active` is separate: it only hides an item from Sell.

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await Promise.all([db.products, db.transactions, db.stockEvents, db.settings].map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

// The visible text of route `route` in a freshly opened app (a fresh live-query cache each time).
async function screenText(route) {
  resetBrowserBack();
  liveResults = new Map();
  const app = await openPosApp();
  try {
    await app.settle();
    await app.toHome();
    [...walk(app.view.tree)].find((node) => node.type?.name === "Home").props.onNavigate(route);
    await app.settle();
    assert.equal(app.route, route);
    return app.text();
  } finally {
    app.restoreConsole();
  }
}

test("1H-1: a removed item disappears from Sell and Items, and comes back when restored", async () => {
  const sugar = await createProduct({ name: "Sugar", price: "12" });
  await createProduct({ name: "Rice", price: "5" });
  assert.match(await screenText("SellWithItems"), /Sugar/);
  assert.match(await screenText("MyItems"), /Sugar/);

  await removeProduct(sugar.id);
  const sell = await screenText("SellWithItems");
  const items = await screenText("MyItems");
  assert.doesNotMatch(sell, /Sugar/);
  assert.doesNotMatch(items, /Sugar/);
  assert.match(sell, /Rice/, "the other item stays");
  assert.match(items, /Rice/);

  const restored = await restoreProduct(sugar.id);
  assert.equal(restored.deletedAt, null);
  assert.match(await screenText("SellWithItems"), /Sugar/);
  assert.match(await screenText("MyItems"), /Sugar/);
});

test("1H-1: a hidden item (active false) is not offered in Sell but is not deleted; Items still lists it", async () => {
  const sugar = await createProduct({ name: "Sugar", price: "12" });
  await createProduct({ name: "Rice", price: "5" });
  await db.products.update(sugar.id, { active: false });
  assert.doesNotMatch(await screenText("SellWithItems"), /Sugar/);
  assert.match(await screenText("MyItems"), /Sugar/);
  const hidden = await db.products.get(sugar.id);
  assert.equal(hidden.deletedAt, null, "hiding is not removing");
  const edited = await updateProduct(sugar.id, { name: "Sugar", price: "13" });
  assert.equal(edited.active, false, "an edit keeps it hidden");
});

test("1H-1: a removed item keeps its id, its sales and its stock events; `active` is untouched", async () => {
  const sugar = await createProduct({ name: "Sugar", price: "12" });
  assert.equal(sugar.deletedAt, null);
  assert.equal(sugar.active, true);
  await setTrackStock(sugar.id, true);
  await recordStockIn({ productId: sugar.id, quantityMilli: 5000 });
  await recordCashSale({ amountPesewas: 1200, saleItems: [saleLine({ productId: sugar.id, name: "Sugar", unitPricePesewas: 1200 })] });

  await removeProduct(sugar.id, { now: 1_800_000_000_000 });
  const removed = await db.products.get(sugar.id);
  assert.equal(removed.id, sugar.id);
  assert.equal(removed.deletedAt, 1_800_000_000_000);
  assert.equal(removed.updatedAt, 1_800_000_000_000);
  assert.equal(removed.active, true, "removal does not use the hide-from-Sell flag");
  assert.equal(await db.products.count(), 1, "never physically deleted");
  assert.equal(await db.stockEvents.where("productId").equals(sugar.id).count(), 1);
  const [sale] = await db.transactions.toArray();
  assert.equal(JSON.parse(sale.items_json)[0].productId, sugar.id);

  await assert.rejects(removeProduct(sugar.id), /no longer available/);
  await assert.rejects(updateProduct(sugar.id, { name: "Sugar", price: "13" }), /no longer available/);
  // A new item may take the removed one's name; restoring the old one then refuses the duplicate.
  await createProduct({ name: "Sugar", price: "13" });
  await assert.rejects(restoreProduct(sugar.id), /already exists/);
  assert.equal((await db.products.get(sugar.id)).deletedAt, 1_800_000_000_000);
});
