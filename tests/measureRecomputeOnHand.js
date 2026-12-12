// Run in the foreground with: node tests/measureRecomputeOnHand.js
import assert from "node:assert/strict";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

const SALES = [2_000, 20_000];
const RATES = [1, 4, 6];
const ITEMS = 200;
const STOCK_EVENTS = 2_000;
const PULL_RECORDS = 500;
const RUNS = 3;

// withEdgeApp bundles the seed into the real app page. Keeping the clock and the quantities
// deterministic makes the starting cache independently checkable without a timed recompute.
async function seedShop(saleCount, itemCount, stockEventCount, pullCount) {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { recomputeOnHand } = await import("./src/db/stock.js");
  const { PULL_LIMIT, pullOnce } = await import("./src/sync/pull.js");
  const { eventToWire } = await import("./src/sync/wire.js");
  const shopId = await openFreshShop();
  const database = currentShopDatabase();
  const today = new Date().setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const productId = (index) => `item-${index}`;
  const productName = (index) => `Item ${String(index + 1).padStart(3, "0")}`;
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const sold = Array(itemCount).fill(0);
  const sale = (index, remote = false) => {
    const createdAt = today - day * (1 + Math.floor(index / 100)) + (index % 100) * 60_000;
    const lines = [0, 1, 2].map((offset) => {
      const item = (index * 3 + offset) % itemCount;
      if (!remote) sold[item] += 1_000;
      return {
        productId: productId(item), name: productName(item), unit: "piece", quantityMilli: 1_000,
        unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300,
        stockBeforeMilli: 250_000, soldBelowZero: false
      };
    });
    return {
      ...envelope, ...(remote && { deviceId: "other-device" }),
      id: `${remote ? "pulled" : "historic"}-${index}`, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1_500, momoReceivedPesewas: 0, customer_name: "", customer_phone: "",
      items_json: JSON.stringify(lines), note: ""
    };
  };
  const sales = Array.from({ length: saleCount }, (_, index) => sale(index));
  const received = Array(itemCount).fill(0);
  const events = Array.from({ length: stockEventCount }, (_, index) => {
    const item = index % itemCount;
    received[item] += 50_000;
    return {
      ...envelope, id: `stock-${index}`, productId: productId(item), kind: "in", signedQuantityMilli: 50_000,
      createdAt: today - day * (1 + Math.ceil(saleCount / 100)) + index, note: ""
    };
  });
  const products = received.map((quantity, index) => ({
    ...envelope, id: productId(index), name: productName(index), active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: quantity - sold[index],
    createdAt: events[0].createdAt, updatedAt: events[0].createdAt
  }));
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(sales);
    await database.stockEvents.bulkAdd(events);
  });

  const page = {
    events: Array.from({ length: pullCount }, (_, index) => ({ ...eventToWire("transactions", sale(index, true)), seq: index + 1 })),
    things: [], cursor: pullCount, hasMore: false
  };

  function click(selector) {
    const button = document.querySelector(selector);
    if (!button || button.disabled) throw new Error(`Missing enabled button ${selector}`);
    button.click();
  }

  // Capture the first frame with the expected content. The timeout only guards missing content.
  function showContent(action, ready, firstReady) {
    return new Promise((resolve, reject) => {
      let firstReadyAt;
      const watch = () => {
        if (firstReadyAt === undefined && firstReady?.()) firstReadyAt = performance.now();
        if (ready() && (!firstReady || firstReadyAt !== undefined)) {
          clearTimeout(timeout);
          resolve(firstReadyAt);
        } else frame = requestAnimationFrame(watch);
      };
      let frame = requestAnimationFrame(watch);
      const timeout = setTimeout(() => {
        cancelAnimationFrame(frame);
        reject(new Error("Timed out waiting for benchmark screen content"));
      }, 20_000);
      action();
    });
  }

  const operations = {
    async recompute() {
      const result = await recomputeOnHand(null, database);
      if (Object.keys(result).length !== itemCount || products.some((product) => result[product.id] !== product.onHandMilli)) {
        throw new Error("Recomputed stock did not match the seed");
      }
    },
    sell: () => showContent(() => click("[data-home-sell]"),
      () => document.querySelectorAll("main [data-item-tile]").length === itemCount,
      () => Boolean(document.querySelector("main [data-item-tile] [data-stock-chip]")?.getClientRects().length)),
    save: () => showContent(() => {
      const done = [...document.querySelectorAll("main button")].find((button) => button.textContent.trim() === "Done");
      if (!done || done.disabled) throw new Error("Cash sale is not ready to save");
      done.click();
    }, () => [...document.querySelectorAll("main h1")].some((heading) => heading.textContent.trim() === "Sale recorded") &&
      document.querySelector("main")?.textContent.includes(productName(2))),
    async pull() {
      const result = await pullOnce(shopId, { database, fetchPage: async (request) => {
        if (request.shopId !== shopId || request.since !== 0 || request.limit !== PULL_LIMIT) throw new Error("Unexpected pull request");
        return page;
      } });
      if (result.error) throw result.error;
      if (result.pages !== 1 || result.applied !== pullCount || result.cursor !== pullCount) throw new Error("Pull page was not applied");
    }
  };

  window.benchmark = {
    database,
    async measure(step) {
      const tasks = [];
      const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
      observer.observe({ type: "longtask" });
      const start = performance.now();
      const firstReadyAt = await operations[step]();
      const end = performance.now();
      // The final task can end after the operation's promise resolves. Let it finish before collecting.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      tasks.push(...observer.takeRecords());
      observer.disconnect();
      return {
        elapsed: end - start,
        firstReady: (firstReadyAt ?? end) - start,
        longestTask: Math.max(0, ...tasks.filter((task) => task.startTime + task.duration > start && task.startTime < end).map((task) => task.duration))
      };
    }
  };
}

function summary(samples, field) {
  const sorted = samples.map((sample) => sample[field]).sort((a, b) => a - b);
  return `${Math.round(sorted[1])} / ${Math.round(sorted.at(-1))}`;
}

assert.ok(browser, "Edge or Chrome is required (set HEADER_TEST_BROWSER)");
const seeds = Object.fromEntries(SALES.map((count) => [count, `await (${seedShop})(${count}, ${ITEMS}, ${STOCK_EVENTS}, ${PULL_RECORDS});`]));
console.log(`Browser: ${browser}`);
console.log("Milliseconds, median / worst over three runs. Long task columns use 0 when none reached 50 ms.");
console.log("Sales | CPU | Recompute | Recompute task | Save | Save task | All Sell tiles | Sell task | Pull | Pull task | First Sell tiles");
await withEdgeApp({ seeds }, async (app) => {
  const throttle = (rate) => app.send("Emulation.setCPUThrottlingRate", { rate });
  const measure = (step) => app.evaluate(`window.benchmark.measure(${JSON.stringify(step)})`);
  const open = async (count, rate) => {
    await throttle(1);
    await app.open(count, 390, 844);
    await waitFor(() => app.evaluate(`!!document.querySelector('[data-home-sell]')`), "the Home Sell action");
    await app.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    await throttle(rate);
  };
  for (const count of SALES) {
    for (const rate of RATES) {
      const samples = { recompute: [], save: [], sell: [], pull: [] };
      for (let run = 0; run < RUNS; run += 1) {
        await open(count, rate);
        samples.recompute.push(await measure("recompute"));
        samples.sell.push(await measure("sell"));
        for (const item of ["Item 001", "Item 002", "Item 003"]) {
          await app.click(`^${item},`);
          await app.click("^Add 1$");
          await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="${item}"] [data-count-badge]')`), `${item} in the cart`);
        }
        await app.click("^Next");
        await app.shows("\\bDone$");
        samples.save.push(await measure("save"));
        assert.deepEqual(await app.evaluate(`(async () => {
          const database = window.benchmark.database;
          const saved = await database.transactions.orderBy("createdAt").last();
          return [await database.transactions.count(), saved.amountPesewas, JSON.parse(saved.items_json).map((line) => line.productId)];
        })()`), [count + 1, 1_500, ["item-0", "item-1", "item-2"]]);

        await open(count, rate);
        samples.pull.push(await measure("pull"));
        assert.equal(await app.evaluate("window.benchmark.database.transactions.count()"), count + PULL_RECORDS);
      }
      const columns = Object.values(samples).flatMap((step) => [summary(step, "elapsed"), summary(step, "longestTask")]);
      console.log([count, `${rate}x`, ...columns, summary(samples.sell, "firstReady")].join(" | "));
    }
  }
});
