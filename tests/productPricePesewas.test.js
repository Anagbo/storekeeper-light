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

test("a blank price stores null (not priced yet, never 0); a typed 0 is still refused as before", async () => {
  const water = await createProduct({ name: "Water", price: "" });
  assert.equal(water.defaultPricePesewas, null);
  assert.equal("defaultPricePesewas" in await db.products.get(water.id), true);
  await assert.rejects(createProduct({ name: "Milo", price: "0" }), /greater than (?<!GH)₵0\.00/);
  await assert.rejects(createProduct({ name: "Milo", price: "0.00" }), /greater than (?<!GH)₵0\.00/);
  assert.equal(await db.products.where("name").equals("Milo").count(), 0);
  // Clearing the price of a priced item saves null too.
  const bread = await createProduct({ name: "Bread", price: "5" });
  assert.equal((await updateProduct(bread.id, { name: "Bread", price: "" })).defaultPricePesewas, null);
});

test("starter items are saved not priced yet (null)", async () => {
  await addStarterProducts(["Sugar", "Rice"]);
  const products = await db.products.toArray();
  assert.equal(products.length, 2);
  for (const product of products) assert.equal(product.defaultPricePesewas, null, product.name);
});

test("the 37 number pad's whole pesewas are stored as they are", async () => {
  const sugar = await createProduct({ name: "Sugar" });
  const priced = await updateProduct(sugar.id, { name: "Sugar", pricePesewas: 805 });
  assert.equal(priced.defaultPricePesewas, 805);
});

test("no saved product holds a decimal price (a price is whole pesewas or null)", async () => {
  await createProduct({ name: "Rice", price: "0.01" });
  await createProduct({ name: "Oil", price: "99.99" });
  await addStarterProducts(["Sugar"]);
  const products = await db.products.toArray();
  assert.ok(products.length >= 2);
  for (const product of products) {
    const price = product.defaultPricePesewas;
    assert.ok(price === null || Number.isSafeInteger(price), `${product.name}: ${price}`);
  }
});
