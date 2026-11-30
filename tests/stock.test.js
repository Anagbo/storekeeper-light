import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { STOCK_ADJUST_REASONS, STOCK_EVENT_KINDS, stockEventProblem } from "../src/utils/derivedStock.js";
import { stockEvent } from "./helpers/builders.js";

// Data model 1F (target-data-model.md section 12): stock events and the derived on-hand.

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

test("a new item does not track stock and has no on-hand; an edit keeps it that way", async () => {
  const bread = await createProduct({ name: "Bread", pricePesewas: 500 });
  assert.equal(bread.trackStock, false);
  assert.equal("onHandMilli" in bread, false);
  const edited = await updateProduct(bread.id, { name: "Bread loaf", pricePesewas: 600 });
  assert.equal(edited.trackStock, false);
  assert.equal("onHandMilli" in edited, false);
});

test("stock events: three kinds, five adjustment reasons, and the builder makes valid ones", () => {
  assert.deepEqual(STOCK_EVENT_KINDS, ["in", "count", "adjust"]);
  assert.deepEqual(STOCK_ADJUST_REASONS, ["damaged", "lost", "expired", "correction", "other"]);
  assert.equal(stockEventProblem(stockEvent({ quantity: 3 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "adjust", quantity: -2 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "count", countedQuantityMilli: 4000, signedQuantityMilli: 1000 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "in", quantity: -1, reversalOf: "e-1" })), "", "a reversal has the opposite sign");
});

test("stock events: a bad event is named, never saved silently", () => {
  assert.notEqual(stockEventProblem(stockEvent({ productId: "" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "sale" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ signedQuantityMilli: 1.5 })), "");
  assert.notEqual(stockEventProblem(stockEvent({ quantity: 0 })), "", "stock in must add something");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "count", signedQuantityMilli: 0 })), "", "a count needs its count");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "adjust", reason: "stolen" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "adjust", signedQuantityMilli: 0 })), "");
  assert.notEqual(stockEventProblem(stockEvent({ unitCostPesewas: 2.5 })), "");
});
