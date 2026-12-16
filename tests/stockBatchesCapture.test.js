import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { eventFromWire, eventToWire } from "../src/sync/wire.js";
import { stockEventProblem } from "../src/utils/derivedStock.js";
import { becomeRole, freshShop } from "./helpers/roleApp.js";

// Stock batches capture: deliveryId, blank cost, opening stock, arrivedAt. On hand and money unchanged.
let m;
let shopId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});

const on = (countedQuantityMilli, unit = "piece") => ({ trackStock: true, unit, lowStockAtMilli: null, countedQuantityMilli });
// The start of the local day `count` days before `from`.
const daysAgo = (count, from = new Date()) => new Date(from.getFullYear(), from.getMonth(), from.getDate() - count).getTime();
const events = async (productId) => (await m.db.stockEvents.where("productId").equals(productId).toArray()).sort((a, b) => a.createdAt - b.createdAt);

test("lines of one Save share one deliveryId; two Saves differ", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", stock: on(null) });
  const sugar = await m.products.createProduct({ name: "Sugar", price: "5", stock: on(null) });
  const first = await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000 }, { productId: sugar.id, quantityMilli: 2000 }] });
  const second = await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000 }] });
  assert.equal(typeof first[0].deliveryId, "string");
  assert.equal(first[0].deliveryId, first[1].deliveryId);
  assert.notEqual(first[0].deliveryId, second[0].deliveryId);
});

test("blank cost: the owner's event gets the item cost (0 stays 0) and the item cost is unchanged", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(null) });
  const free = await m.products.createProduct({ name: "Sample", price: "5", cost: "0", stock: on(null) });
  const plain = await m.products.createProduct({ name: "Plain", price: "5", stock: on(null) });
  await m.stock.recordStockArrived({ lines: [bread, free, plain].map((item) => ({ productId: item.id, quantityMilli: 1000 })) });
  const [a] = await events(bread.id);
  const [b] = await events(free.id);
  const [c] = await events(plain.id);
  assert.equal(a.unitCostPesewas, 300);
  assert.equal(b.unitCostPesewas, 0);
  assert.equal("unitCostPesewas" in c, false, "an item without a cost has no cost field");
  assert.equal((await m.db.products.get(bread.id)).cost_price_pesewas, 300);
  assert.equal((await m.db.products.get(plain.id)).cost_price_pesewas ?? null, null);
  for (const event of [a, b, c]) assert.equal("costFlag" in event, false);
});

test("blank cost: a phone without set_costs writes no cost field", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(null) });
  await becomeRole(m, shopId, "salesperson");
  await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000 }] });
  const [event] = await events(bread.id);
  assert.equal("unitCostPesewas" in event, false);
  assert.equal((await m.db.products.get(bread.id)).cost_price_pesewas, 300);
});

test("typed cost: written as typed and the item cost still updates", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(null) });
  await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000, unitCostPesewas: 380 }] });
  assert.equal((await events(bread.id))[0].unitCostPesewas, 380);
  assert.equal((await m.db.products.get(bread.id)).cost_price_pesewas, 380);
});

test("opening stock: the first count of a new item, with the item cost when it has one", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(20000) });
  const plain = await m.products.createProduct({ name: "Plain", price: "5", stock: on(5000) });
  const [first] = await events(bread.id);
  assert.equal(first.kind, "count");
  assert.equal(first.opening, true);
  assert.equal(first.unitCostPesewas, 300);
  assert.equal(first.signedQuantityMilli, 20000);
  const [second] = await events(plain.id);
  assert.equal(second.opening, true);
  assert.equal("unitCostPesewas" in second, false);
  assert.equal((await m.db.products.get(bread.id)).onHandMilli, 20000);
});

test("opening stock: a later count, a count after a delivery, or an item with events never has it", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(20000) });
  await m.stock.recordStockCounts({ counts: [{ productId: bread.id, countedQuantityMilli: 30000 }] });
  await m.products.updateProduct(bread.id, { name: "Bread", price: "5", cost: "3", stock: on(40000) });
  assert.deepEqual((await events(bread.id)).map((event) => event.opening === true), [true, false, false]);

  const rice = await m.products.createProduct({ name: "Rice", price: "5", stock: on(null) });
  await m.stock.recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 1000 }] });
  await m.products.updateProduct(rice.id, { name: "Rice", price: "5", stock: on(9000) });
  assert.deepEqual((await events(rice.id)).map((event) => event.opening === true), [false, false]);
});

test("opening stock: quantity 0 writes nothing; counting switched on for an untracked item is opening", async () => {
  const empty = await m.products.createProduct({ name: "Empty", price: "5", stock: on(0) });
  assert.equal((await events(empty.id)).length, 0);
  const salt = await m.products.createProduct({ name: "Salt", price: "5", cost: "2" });
  await m.products.updateProduct(salt.id, { name: "Salt", price: "5", cost: "2", stock: on(7000) });
  const [event] = await events(salt.id);
  assert.equal(event.opening, true);
  assert.equal(event.unitCostPesewas, 200);
});

test("a count equal to on hand still writes nothing", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", stock: on(20000) });
  await m.products.updateProduct(bread.id, { name: "Bread", price: "5", stock: on(20000) });
  assert.equal((await events(bread.id)).length, 1);
});

test("arrivedAt: given, it is on every line and createdAt stays the save time; absent when not given", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", stock: on(null) });
  const sugar = await m.products.createProduct({ name: "Sugar", price: "5", stock: on(null) });
  const now = Date.now();
  const day = daysAgo(3);
  const lines = [{ productId: bread.id, quantityMilli: 1000 }, { productId: sugar.id, quantityMilli: 1000 }];
  const dated = await m.stock.recordStockArrived({ lines, now, arrivedAt: day });
  assert.deepEqual(dated.map((event) => [event.arrivedAt, event.createdAt]), [[day, now], [day, now]]);
  const today = await m.stock.recordStockArrived({ lines });
  assert.equal(today.some((event) => "arrivedAt" in event), false);
  assert.equal((await m.db.products.get(bread.id)).onHandMilli, 2000);
});

test("arrivedAt: a salesperson can set it too", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", stock: on(null) });
  await becomeRole(m, shopId, "salesperson");
  const day = daysAgo(3);
  const [event] = await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000 }], arrivedAt: day });
  assert.equal(event.arrivedAt, day);
});

test("wire round trip keeps deliveryId, opening and arrivedAt", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", cost: "3", stock: on(1000) });
  const day = daysAgo(3);
  await m.stock.recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000 }], arrivedAt: day });
  for (const stored of await events(bread.id)) {
    const wire = eventToWire("stockEvents", stored);
    for (const field of ["deliveryId", "opening", "arrivedAt"]) assert.equal(field in wire.payload, field in stored);
    const { record } = eventFromWire(JSON.parse(JSON.stringify(wire)));
    for (const field of ["deliveryId", "opening", "arrivedAt"]) assert.equal(record[field], stored[field]);
  }
});

test("validator: the new fields are accepted and refused as specified; old events stay valid", () => {
  const id = "0193a8c0-0000-7000-8000-000000000201";
  const base = { productId: id, kind: "in", signedQuantityMilli: 1000, createdAt: Date.UTC(2026, 11, 16) };
  assert.equal(stockEventProblem(base), "");
  assert.equal(stockEventProblem({ ...base, deliveryId: "abc", arrivedAt: Date.UTC(2026, 11, 1) }), "");
  assert.equal(stockEventProblem({ ...base, kind: "count", countedQuantityMilli: 1000, opening: true }), "");
  for (const bad of [{ deliveryId: "" }, { deliveryId: 5 }, { opening: false }, { opening: "yes" }, { arrivedAt: 1.5 }, { arrivedAt: "x" },
    { arrivedAt: Date.UTC(2019, 11, 31) }, { arrivedAt: base.createdAt + 1 }]) {
    assert.notEqual(stockEventProblem({ ...base, ...bad }), "", JSON.stringify(bad));
  }
});
