import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { addStarterProducts, createProduct, updateProduct } from "../src/db/products.js";

// Data model 1B: defaultPricePesewas is whole pesewas. The person still types cedis; the save turns
// them into pesewas (toPesewas), and nothing stores a decimal price.

beforeEach(async () => {
  db.close();
  await db.delete();
  await db.open();
});

after(async () => {
  db.close();
  await db.delete();
});

test('saving "12.50" stores 1250 pesewas, and an edit to "4.05" stores 405', async () => {
  const bread = await createProduct({ name: "Bread", price: "12.50" });
  assert.equal(bread.defaultPricePesewas, 1250);
  assert.equal((await db.products.get(bread.id)).defaultPricePesewas, 1250);
  const edited = await updateProduct(bread.id, { name: "Bread", price: "4.05" });
  assert.equal(edited.defaultPricePesewas, 405);
});

test("a blank price stores 0 (no price yet); a typed 0 is still refused as before", async () => {
  const water = await createProduct({ name: "Water", price: "" });
  assert.equal(water.defaultPricePesewas, 0);
  await assert.rejects(createProduct({ name: "Milo", price: "0" }), /greater than (?<!GH)₵0\.00/);
});

test("the 37 number pad's whole pesewas are stored as they are", async () => {
  const sugar = await createProduct({ name: "Sugar" });
  const priced = await updateProduct(sugar.id, { name: "Sugar", pricePesewas: 805 });
  assert.equal(priced.defaultPricePesewas, 805);
});

test("no saved product holds a decimal price", async () => {
  await createProduct({ name: "Rice", price: "0.01" });
  await createProduct({ name: "Oil", price: "99.99" });
  await addStarterProducts(["Sugar"]);
  const products = await db.products.toArray();
  assert.ok(products.length >= 2);
  for (const product of products) {
    assert.ok(Number.isSafeInteger(product.defaultPricePesewas), `${product.name}: ${product.defaultPricePesewas}`);
  }
});
