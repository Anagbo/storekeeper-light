import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { DEFAULT_UNIT, UNITS, isUnit, normalizeUnit, unitAllowsFraction } from "../src/lib/units.js";

test("units: one list, piece is the default, only kg and litre allow fractions", () => {
  assert.deepEqual(UNITS, ["piece", "kg", "litre", "pack", "bag", "dozen", "bottle", "other"]);
  assert.equal(isUnit("box"), false, "box is not in the contract");
  assert.equal(DEFAULT_UNIT, "piece");
  assert.deepEqual(UNITS.filter(unitAllowsFraction), ["kg", "litre"]);
  assert.equal(isUnit("unit"), false, "the old hidden unit is gone");
  assert.equal(normalizeUnit(undefined), "piece");
  assert.equal(normalizeUnit("kg"), "kg");
  assert.throws(() => normalizeUnit("unit"), TypeError);
});

test("a new item is a piece, and an edit keeps its unit", async () => {
  await db.open();
  const bread = await createProduct({ name: "Bread", pricePesewas: 500 });
  assert.equal(bread.unit, "piece");
  await db.products.update(bread.id, { unit: "kg" });
  const edited = await updateProduct(bread.id, { name: "Bread", pricePesewas: 600 });
  assert.equal(edited.unit, "kg");
  await db.delete();
});
