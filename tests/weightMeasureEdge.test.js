import { test } from "node:test";
import { buildApp, createSite, WORKER_READY } from "./helpers/builtApp.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// How long the production build takes to a Sell tile that can be tapped, and its JavaScript memory, on a cheap phone: real
// Edge, 390px, 6x CPU slowdown, a shop with 200 items and 5,000 sales. It only prints, so it runs only when asked for:
//   $env:WEIGHT_MEASURE = "1"; node --test tests/weightMeasureEdge.test.js
// Three rounds in one browser, each a phone that never opened the app (first visit, slow network) and then the same phone
// with no network (second visit); the middle one of the three counts.
const ROUNDS = 3;
const SLOW = { latency: 300, bytesPerMs: 400 };
const skip = !browser ? "no Chrome or Edge found (set HEADER_TEST_BROWSER)" : process.env.WEIGHT_MEASURE !== "1" ? "a measurement: set WEIGHT_MEASURE to 1" : false;

const SEED = `
  const shopId = await openFreshShop();
  const today = new Date().setHours(0, 0, 0, 0);
  const envelope = { shopId, deviceId: "seed-device", actorId: "u-1", v: 1 };
  const idOf = (kind, index) => "0190aaaa-000" + kind + "-7000-8000-" + String(index).padStart(12, "0");
  const names = ["Rice, local 5 kg", "Sardines in tomato", "Washing soap", "Cooking oil 1 litre", "Milk powder tin"];
  await db.products.bulkAdd(Array.from({ length: 200 }, (_, index) => ({
    ...envelope, id: idOf(1, index), name: names[index % 5] + " " + index, category: "Food", active: true, trackStock: false, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, createdAt: today, updatedAt: today
  })));
  await db.transactions.bulkAdd(Array.from({ length: 5000 }, (_, index) => {
    const createdAt = new Date(today - (1 + Math.floor(index / 25)) * 86400000).setHours(8, index % 60, index % 60, index % 1000);
    const lines = [index % 200, (index * 7) % 200].map((item) => ({ productId: idOf(1, item), name: names[item % 5] + " " + item, unit: "piece", quantityMilli: 1000, unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300 }));
    return {
      ...envelope, id: idOf(2, index), type: "sale", createdAt, updatedAt: createdAt, amountPesewas: 1000, total_amount: 1000, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1000, momoReceivedPesewas: 0, customer_name: "", customer_phone: "", items_json: JSON.stringify(lines), note: ""
    };
  }));`;

// Keeps the moment the first item tile is there and a tap in its middle would reach it (from the start of the visit).
const FIRST_TAP = `(() => {
  const look = () => {
    const tile = document.querySelector("[data-item-tile]");
    if (tile && !tile.disabled && !tile.closest("[inert]")) {
      const { left, top, width, height } = tile.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      if (hit && tile.contains(hit)) { window.__tapAt = performance.now(); return; }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})();`;

const middle = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];

test("seconds to Sell and memory of the production build (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  const site = createSite(await buildApp());
  await withEdgeApp({ seeds: { shop: SEED }, site }, async (app) => {
    await app.open("shop", 390, 844);
    await app.send("Performance.enable");
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: FIRST_TAP });
    const visit = async () => {
      await app.visit();
      const tapAt = await waitFor(() => app.evaluate("window.__tapAt"), "a Sell tile", 60_000);
      // Timed: the service worker's own downloads after this are not measured, so they need not be slow.
      site.slow = null;
      await sleep(1_000);
      await app.send("HeapProfiler.collectGarbage");
      const { metrics } = await app.send("Performance.getMetrics");
      return { seconds: tapAt / 1000, memory: metrics.find(({ name }) => name === "JSHeapUsedSize").value / 1024 / 1024 };
    };
    const rounds = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      await app.forgetApp();
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      Object.assign(site, { offline: false, slow: SLOW, requests: [] });
      const first = await visit();
      const before = site.requests.length;
      await app.evaluate(WORKER_READY);
      site.offline = true;
      const second = await visit();
      rounds.push({ first, second });
      t.diagnostic(`round ${round + 1}: first visit ${first.seconds.toFixed(1)} s, ${first.memory.toFixed(1)} MB (${before} requests); second visit offline ${second.seconds.toFixed(1)} s, ${second.memory.toFixed(1)} MB`);
    }
    const of = (visitName, key) => middle(rounds.map((round) => round[visitName][key])).toFixed(1);
    t.diagnostic(`MIDDLE: first visit ${of("first", "seconds")} s, second visit offline ${of("second", "seconds")} s; memory ${of("first", "memory")} MB, second visit ${of("second", "memory")} MB`);
  });
});
