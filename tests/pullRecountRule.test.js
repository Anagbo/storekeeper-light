import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { applyPullPage } from "../src/sync/pull.js";
import { eventToWire } from "../src/sync/wire.js";
import { STOCK_SALE_TYPES } from "../src/utils/derivedStock.js";
import { payment, product, productIdFor, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";

// rules_global.stock_saves_one_pass point 2: which pulled pages work the on-hand out again. The phone
// starts with a wrong cached on-hand for Rice, so a recount shows as the right number and no recount
// leaves the wrong one.
const SHOP = productIdFor(100);
const NAME = "pull-recount-rule";
const OTHER_PHONE = "other-phone";
const WRONG = 777_000;
const T = Date.now();
const RICE = productIdFor(1);
const SUGAR = productIdFor(2);
const envelope = { shopId: SHOP, deviceId: OTHER_PHONE, actorId: "other-owner", v: 1 };
const soldRice = (quantity) => [saleLine({ productId: RICE, name: "Rice", quantity }, { saved: true })];
const firstSale = sale({ ...envelope, id: productIdFor(11), items: soldRice(3), createdAt: T });
let database;
let cursor;

beforeEach(async () => {
  await Dexie.delete(NAME);
  database = createShopDatabase(SHOP, { name: NAME });
  await database.open();
  cursor = 0;
  // Rice: 10 arrived and 3 sold, so 7 on hand.
  await database.products.add(product({ ...envelope, id: RICE, name: "Rice", trackStock: true, onHandMilli: WRONG, createdAt: T, updatedAt: T }));
  await database.stockEvents.add(stockEvent({ ...envelope, id: productIdFor(10), productId: RICE, quantity: 10, createdAt: T }));
  await database.transactions.add(firstSale);
});
afterEach(() => database.close());

const onHand = async (id = RICE) => (await database.products.get(id)).onHandMilli;

async function pull({ events = [], things = [] }, applied = events.length + things.length) {
  cursor += 1;
  const page = {
    events: events.map(([table, record]) => ({ ...eventToWire(table, record), seq: cursor })),
    things: things.map((thing) => ({ ...thing, seq: cursor })),
    cursor
  };
  assert.equal(await applyPullPage(database, page, T), applied);
}

function itemChange(id, data, t = T + 1_000) {
  const fieldClock = Object.fromEntries(Object.keys(data).map((field) => [field, { t, d: OTHER_PHONE }]));
  return { id, shopId: SHOP, kind: "product", data, fieldClock, updatedAt: t };
}

const transaction = (fields) => ["transactions", {
  ...envelope, id: productIdFor(20), amountPesewas: 500, total_amount: 500, items_json: "[]", note: "", createdAt: T + 1, ...fields
}];
const expense = (fields) => transaction({ id: productIdFor(21), type: "expense", ...fields });

for (const type of STOCK_SALE_TYPES) {
  test(`recount: a ${type}`, async () => {
    await pull({ events: [["transactions", sale({ ...envelope, type, items: soldRice(2), createdAt: T + 1 })]] });
    assert.equal(await onHand(), 5_000);
  });
}

test("recount: the undo of a sale", async () => {
  await pull({ events: [["transactions", saleReversal(firstSale, { ...envelope, createdAt: T + 1 })]] });
  assert.equal(await onHand(), 10_000);
});

for (const [label, fields, expected] of [
  ["stock arrived", { quantity: 4 }, 11_000],
  ["a count", { kind: "count", countedQuantityMilli: 6_000, quantity: -1 }, 6_000],
  ["an adjustment", { kind: "adjust", quantity: -2 }, 5_000]
]) {
  test(`recount: ${label}`, async () => {
    await pull({ events: [["stockEvents", stockEvent({ ...envelope, productId: RICE, createdAt: T + 1, ...fields })]] });
    assert.equal(await onHand(), expected);
  });
}

test("recount: a new item whose stock events and sales came on an earlier page", async () => {
  await pull({
    events: [
      ["stockEvents", stockEvent({ ...envelope, productId: SUGAR, quantity: 8, createdAt: T + 1 })],
      ["transactions", sale({ ...envelope, items: [saleLine({ productId: SUGAR, name: "Sugar", quantity: 1 }, { saved: true })], createdAt: T + 2 })]
    ]
  });
  await pull({ things: [itemChange(SUGAR, { name: "Sugar", unit: "piece", trackStock: true, active: true, deletedAt: null })] });
  assert.equal(await onHand(SUGAR), 7_000);
});

test("recount: counting switched on for an item", async () => {
  await database.products.update(RICE, { trackStock: false, onHandMilli: undefined });
  await pull({ things: [itemChange(RICE, { trackStock: true })] });
  assert.equal(await onHand(), 7_000);
});

test("recount: one sale among records that need none, whatever the order", async () => {
  const soldTwo = ["transactions", sale({ ...envelope, items: soldRice(2), createdAt: T + 1 })];
  await pull({ events: [expense(), soldTwo], things: [itemChange(RICE, { name: "Long rice" })] });
  assert.equal(await onHand(), 5_000);
  await database.products.update(RICE, { onHandMilli: WRONG });
  const soldOne = ["transactions", sale({ ...envelope, items: soldRice(1), createdAt: T + 3 })];
  await pull({ events: [soldOne, expense({ id: productIdFor(22) })], things: [itemChange(RICE, { name: "Rice" }, T + 2_000)] });
  assert.equal(await onHand(), 4_000);
});

for (const type of ["expense", "supplier_payment", "income", "manual_debt", "debt_adjustment"]) {
  test(`no recount: ${type} alone`, async () => {
    await pull({ events: [transaction({ type })] });
    assert.equal(await onHand(), WRONG);
  });
}

test("no recount: a payment", async () => {
  await pull({ events: [["payments", payment({ ...envelope, createdAt: T + 1 })]] });
  assert.equal(await onHand(), WRONG);
});

for (const data of [{ name: "Long rice" }, { defaultPricePesewas: 900 }, { cost_price_pesewas: 300 }, { lowStockAtMilli: 2_000 }, { deletedAt: T + 1_000 }]) {
  test(`no recount: an item's new ${Object.keys(data)[0]}`, async () => {
    await pull({ things: [itemChange(RICE, data)] });
    const [field, value] = Object.entries(data)[0];
    assert.equal((await database.products.get(RICE))[field], value, "the change itself is kept");
    assert.equal(await onHand(), WRONG);
  });
}

test("no recount: trackStock sent again with the value the item has", async () => {
  await pull({ things: [itemChange(RICE, { trackStock: true, name: "Long rice" })] });
  assert.equal(await onHand(), WRONG);
});

test("no recount: a sale the phone already has", async () => {
  await pull({ events: [["transactions", firstSale]] }, 0);
  assert.equal(await onHand(), WRONG);
});
