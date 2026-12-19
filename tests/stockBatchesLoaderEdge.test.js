import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.batch_engine point 12, the one measurement: loadStockBatches over every item of a large shop
// (20,000 sales, 60,000 lines, 200 items, 2,000 deliveries: the shop of measureRecomputeOnHand.js) in a real
// browser. The milliseconds are printed, never asserted; the counts and the quantities are.
const SHOP = { sales: 20_000, items: 200, deliveries: 2_000 };

async function seedLargeShop({ sales, items, deliveries }) {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { recomputeOnHand } = await import("./src/db/stock.js");
  const { loadStockBatches } = await import("./src/db/stockBatches.js");
  const shopId = await openFreshShop();
  const database = currentShopDatabase();
  const today = new Date().setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const days = Math.ceil(sales / 100);
  const firstDay = today - day * (days + 1);
  // The deliveries are spread over the same days as the sales; 100 sales a day.
  const stockEvents = Array.from({ length: deliveries }, (_, index) => ({
    ...envelope, id: `stock-${index}`, productId: `item-${index % items}`, kind: "in", signedQuantityMilli: 50_000, unitCostPesewas: 300 + (index % 7),
    createdAt: firstDay + Math.floor(index / items) * Math.floor(days / (deliveries / items)) * day, note: ""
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
  const products = Array.from({ length: items }, (_, index) => ({
    ...envelope, id: `item-${index}`, name: `Item ${index + 1}`, active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 200_000, createdAt: firstDay, updatedAt: firstDay
  }));
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(transactions);
    await database.stockEvents.bulkAdd(stockEvents);
  });

  window.loadAll = async () => {
    const start = performance.now();
    const result = await loadStockBatches({ productIds: null, withCost: true }, database);
    const milliseconds = performance.now() - start;
    const all = [...result.values()];
    return {
      milliseconds,
      items: all.length,
      batches: all.reduce((total, { batches }) => total + batches.length, 0),
      soldMilli: all.reduce((total, { soldMilli }) => total + soldMilli, 0),
      onHandMilli: all.reduce((total, { onHandMilli }) => total + onHandMilli, 0)
    };
  };
  // The recount of on hand that every pull does reads the same sales: what the read alone costs here.
  window.recount = async () => {
    const start = performance.now();
    await recomputeOnHand(null, database);
    return performance.now() - start;
  };
  // Counted apart from the timed runs: the hook would slow them down.
  window.countSaleReads = async () => {
    let reads = 0;
    const count = (record) => {
      reads += 1;
      return record;
    };
    database.transactions.hook("reading", count);
    await loadStockBatches({ productIds: null, withCost: true }, database);
    database.transactions.hook("reading").unsubscribe(count);
    return reads;
  };
}

test("one load of every item of a large shop reads each sale once", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async (t) => {
  const seeds = { large: `await (${seedLargeShop})(${JSON.stringify(SHOP)});` };
  await withEdgeApp({ seeds }, async (app) => {
    await app.open("large", 390, 844);
    for (const rate of [1, 6]) {
      await app.send("Emulation.setCPUThrottlingRate", { rate });
      const times = [];
      const recounts = [];
      for (let run = 0; run < 3; run += 1) {
        const { milliseconds, ...counts } = await app.evaluate("window.loadAll()");
        assert.deepEqual(counts, {
          items: SHOP.items, batches: SHOP.deliveries, soldMilli: SHOP.sales * 3 * 1_000,
          onHandMilli: SHOP.deliveries * 50_000 - SHOP.sales * 3 * 1_000
        });
        times.push(Math.round(milliseconds));
        recounts.push(Math.round(await app.evaluate("window.recount()")));
      }
      t.diagnostic(`recomputeOnHand in the same shop, CPU ${rate}x slower: ${recounts.join(", ")} ms`);
      t.diagnostic(`loadStockBatches, ${SHOP.items} items, ${SHOP.sales} sales, CPU ${rate}x slower: ${times.join(", ")} ms`);
    }
    await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const reads = await app.evaluate("window.countSaleReads()");
    t.diagnostic(`sale records read by one load: ${reads}`);
    assert.equal(reads, SHOP.sales);
  });
});
