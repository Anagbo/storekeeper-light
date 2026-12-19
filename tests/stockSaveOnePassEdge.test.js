import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.stock_saves_one_pass point 4, the one measurement: a Count stock of 50 changed items and a
// Stock arrived of 20 lines on a large shop (20,000 sales, 60,000 lines, 200 items, the shop of
// stockBatchesLoaderEdge) in a real browser, 6 times slower. The milliseconds are printed, never asserted;
// the reads and the saved figures are. A save over the 15 s limit fails here as it would on a phone.
const SHOP = { sales: 20_000, items: 200, deliveries: 2_000 };
const COUNTED = 50;
const LINES = 20;
const RATE = 6;

async function seedLargeShop({ sales, items, deliveries }) {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { recordStockArrived, recordStockCounts } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  const database = currentShopDatabase();
  const day = 86_400_000;
  const days = Math.ceil(sales / 100);
  const firstDay = new Date().setHours(0, 0, 0, 0) - day * (days + 1);
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const stockEvents = Array.from({ length: deliveries }, (_, index) => ({
    ...envelope, id: `stock-${index}`, productId: `item-${index % items}`, kind: "in", signedQuantityMilli: 50_000, unitCostPesewas: 300,
    createdAt: firstDay + Math.floor(index / items) * day, note: ""
  }));
  const transactions = Array.from({ length: sales }, (_, index) => {
    const createdAt = firstDay + Math.floor(index / 100) * day + (1 + (index % 100)) * 60_000;
    const lines = [0, 1, 2].map((offset) => ({
      productId: `item-${(index * 3 + offset) % items}`, name: "Item", unit: "piece", quantityMilli: 1_000,
      unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300, stockBeforeMilli: 250_000, soldBelowZero: false
    }));
    return {
      ...envelope, id: `sale-${index}`, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1_500, momoReceivedPesewas: 0, customer_name: "", customer_phone: "",
      items_json: JSON.stringify(lines), note: ""
    };
  });
  // Each item: 10 deliveries of 50 and 300 sold, so 200 on hand.
  const products = Array.from({ length: items }, (_, index) => ({
    ...envelope, id: `item-${index}`, name: `Item ${index + 1}`, active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 200_000, createdAt: firstDay, updatedAt: firstDay
  }));
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(transactions);
    await database.stockEvents.bulkAdd(stockEvents);
  });

  const ids = (length) => Array.from({ length }, (_, index) => `item-${index}`);
  const onHand = async (length) => [...new Set((await database.products.bulkGet(ids(length))).map((item) => item.onHandMilli))];
  // One save; each returns the on-hand figures its items hold now (one figure, as every item is alike).
  window.count = async (length, countedQuantityMilli) => {
    const start = performance.now();
    const saved = await recordStockCounts({ counts: ids(length).map((productId) => ({ productId, countedQuantityMilli, reason: "lost" })) });
    return { milliseconds: performance.now() - start, saved: saved.length, onHand: await onHand(length) };
  };
  window.arrive = async (length, quantityMilli) => {
    const start = performance.now();
    const saved = await recordStockArrived({ lines: ids(length).map((productId) => ({ productId, quantityMilli, unitCostPesewas: 320 })) });
    return { milliseconds: performance.now() - start, saved: saved.length, onHand: await onHand(length) };
  };
  // Counted apart from the timed runs: the hook would slow them down.
  window.saleReads = async (save, ...values) => {
    let reads = 0;
    const count = (record) => {
      reads += 1;
      return record;
    };
    database.transactions.hook("reading", count);
    const { milliseconds: _time, ...result } = await window[save](...values);
    database.transactions.hook("reading").unsubscribe(count);
    return { ...result, reads };
  };
}

test("a count of 50 items and a delivery of 20 lines read each sale of a large shop once", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async (t) => {
  const seeds = { large: `await (${seedLargeShop})(${JSON.stringify(SHOP)});` };
  await withEdgeApp({ seeds }, async (app) => {
    await app.open("large", 390, 844);
    const times = { count: [], arrive: [] };
    const timed = async (save, length, value, onHand) => {
      const { milliseconds, ...result } = await app.evaluate(`window.${save}(${length}, ${value})`);
      assert.deepEqual(result, { saved: length, onHand: [onHand] });
      times[save].push(Math.round(milliseconds));
    };
    await app.send("Emulation.setCPUThrottlingRate", { rate: RATE });
    for (const run of [1, 2, 3]) {
      await timed("count", COUNTED, 100_000 + run * 1_000, 100_000 + run * 1_000);
      await timed("arrive", LINES, 5_000, 105_000 + run * 1_000);
    }
    await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    t.diagnostic(`Count stock of ${COUNTED} changed items, ${SHOP.sales} sales, CPU ${RATE}x slower: ${times.count.join(", ")} ms`);
    t.diagnostic(`Stock arrived of ${LINES} lines, ${SHOP.sales} sales, CPU ${RATE}x slower: ${times.arrive.join(", ")} ms`);
    assert.deepEqual(await app.evaluate(`window.saleReads("count", ${COUNTED}, 90000)`), { saved: COUNTED, onHand: [90_000], reads: SHOP.sales });
    assert.deepEqual(await app.evaluate(`window.saleReads("arrive", ${LINES}, 5000)`), { saved: LINES, onHand: [95_000], reads: SHOP.sales });
  });
});
