import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../src/lib/saleItems.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

test("item sale totals reconcile quantity and unit price in whole pesewas", () => {
  const items = normalizeSaleItems([
    saleLine({ productId: productIdFor(1), name: "Bread", quantity: 2, unitPricePesewas: 500 }),
    saleLine({ productId: productIdFor(2), name: "Water", quantity: 1, unitPricePesewas: 300 })
  ]);

  assert.deepEqual(items.map(({ total_amount }) => total_amount), [1000, 300]);
  assert.equal(totalSaleItemsPesewas(items), 1300);
});

test("carried Sell amount is a valid line without a product id", () => {
  const items = normalizeSaleItems([saleLine({ productId: null, name: "Other amount", unitPricePesewas: 500 })]);

  assert.deepEqual(items[0], {
    productId: null,
    name: "Other amount",
    subtitle: "From Sell",
    quantityMilli: 1000,
    unit: "piece",
    unitPricePesewas: 500,
    total_amount: 500
  });
  assert.equal(totalSaleItemsPesewas(items), 500);
  assert.throws(() => normalizeSaleItems([
    saleLine({ productId: null, name: "Other amount", subtitle: "Wrong source", unitPricePesewas: 500 })
  ]), TypeError);
});

test("item sale validation rejects invalid quantities, prices and overflowing totals", () => {
  assert.throws(() => normalizeSaleItems([saleLine({ quantity: 0, unitPricePesewas: 100 })]), TypeError);
  assert.throws(() => normalizeSaleItems([saleLine({ quantity: 1, unitPricePesewas: 0 })]), TypeError);
  assert.throws(() => normalizeSaleItems([saleLine({ quantityMilli: Number.MAX_SAFE_INTEGER, unitPricePesewas: 2000 })]), RangeError);
  assert.throws(() => normalizeSaleItems([saleLine({ quantityMilli: 1.5 })]), TypeError, "quantityMilli is an integer");
  assert.throws(() => normalizeSaleItems([{ productId: productIdFor(1), name: "Bread", quantity: 1, unitPricePesewas: 100 }]), TypeError, "a whole-number quantity is not a sale line");
  assert.throws(() => normalizeSaleItems([saleLine({ unit: "unit" })]), TypeError, "only units from src/lib/units.js");
  assert.throws(() => totalSaleItemsPesewas([
    saleLine({ productId: productIdFor(1), name: "Bread", unitPricePesewas: Number.MAX_SAFE_INTEGER }),
    saleLine({ productId: productIdFor(2), name: "Water", unitPricePesewas: 1 })
  ]), RangeError);
});

test("the cost snapshot is passed through, never dropped (wiring COST IS PRIVATE)", () => {
  const items = normalizeSaleItems([
    saleLine({ productId: productIdFor(1), name: "Bread", quantity: 2, unitPricePesewas: 1000, cost: 700 }),
    saleLine({ productId: productIdFor(2), name: "Water", unitPricePesewas: 300, cost: 0 }),
    saleLine({ productId: productIdFor(3), name: "Milo", unitPricePesewas: 300, cost: null }),
    saleLine({ productId: productIdFor(4), name: "Soap", unitPricePesewas: 300 })
  ]);
  assert.equal(items[0].cost_at_sale_pesewas, 700);
  assert.equal(items[1].cost_at_sale_pesewas, 0);
  assert.equal(items[2].cost_at_sale_pesewas, null);
  assert.equal(Object.hasOwn(items[2], "cost_at_sale_pesewas"), true, "null is kept as null");
  assert.equal(Object.hasOwn(items[3], "cost_at_sale_pesewas"), false, "an absent snapshot is not invented");
  assert.throws(() => normalizeSaleItems([
    saleLine({ unitPricePesewas: 1000, cost: -5 })
  ]), /cost snapshot/);
});
