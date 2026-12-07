import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getPreference, saveSellMode, setPreference, shouldShowPosSetup } from "../src/db/preferences.js";
import { addStarterProducts } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { product, productIdFor, sale, saleLine } from "./helpers/builders.js";

const tables = [
  db.products,
  db.transactions,
  db.debts,
  db.customers,
  db.suppliers,
  db.settings
];

before(async () => {
  await db.open();
});

beforeEach(async () => {
  await Promise.all(tables.map((table) => table.clear()));
});

after(async () => {
  db.close();
  await db.delete();
});

test("first-run setup is offered only for a new shop that has not completed setup", async () => {
  assert.equal(await shouldShowPosSetup(), true);
  await setPreference("posSetupCompleted", true);
  assert.equal(await shouldShowPosSetup(), false);

  await db.settings.clear();
  await db.products.add(product({ name: "Rice" }));
  assert.equal(await shouldShowPosSetup(), false);
  await db.products.clear();
  await db.transactions.add(sale({ id: "existing-sale" }));
  assert.equal(await shouldShowPosSetup(), false);
  assert.equal(await getPreference("missing", "fallback"), "fallback");
});

test("the selected sell mode is saved in settings and rejects unknown modes", async () => {
  await saveSellMode("items");
  assert.equal(await getPreference("sellMode"), "items");
  await saveSellMode("numbers");
  assert.equal(await getPreference("sellMode"), "numbers");
  await assert.rejects(saveSellMode("amount"), /Choose numbers or items/);
});

test("cash and MoMo sale persistence records split tender and item detail atomically", async () => {
  const transaction = await recordCashSale({
    amountPesewas: 1500,
    cashReceivedPesewas: 1000,
    momoReceivedPesewas: 500,
    saleItems: [saleLine({ productId: productIdFor(1), name: "Rice", quantity: 3, unitPricePesewas: 500 })],
    now: 123
  });

  assert.equal(transaction.payment_method, "split");
  assert.equal(transaction.cashReceivedPesewas, 1000);
  assert.equal(transaction.momoReceivedPesewas, 500);
  assert.deepEqual(JSON.parse(transaction.items_json), [
    { ...saleLine({ productId: productIdFor(1), name: "Rice", quantity: 3, unitPricePesewas: 500, cost: null }, { saved: true }), stockBeforeMilli: null }
  ]);
  assert.deepEqual(await db.transactions.toArray(), [transaction]);
});

test("starter products retain the selected category and ignore unknown items", async () => {
  await addStarterProducts([
    { name: "MTN airtime", category: "Phone and airtime" },
    { name: "Not a starter item", category: "Phone and airtime" }
  ]);
  const [product] = await db.products.toArray();
  assert.equal(product.name, "MTN airtime");
  assert.equal(product.category, "Phone and airtime");
  assert.equal(product.defaultPricePesewas, null, "a starter item is not priced yet");
});

test("invalid cash and MoMo totals or item totals do not write sale transactions", async () => {
  await assert.rejects(recordCashSale({
    amountPesewas: 1000,
    cashReceivedPesewas: 400,
    momoReceivedPesewas: 500
  }), /add up to the sale amount/);
  await assert.rejects(recordCashSale({
    amountPesewas: 1000,
    saleItems: [saleLine({ productId: productIdFor(1), name: "Rice", unitPricePesewas: 500 })]
  }), /Item totals must match/);
  assert.equal(await db.transactions.count(), 0);
});
