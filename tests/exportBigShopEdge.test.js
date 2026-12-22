import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// How long the Excel file of What sells takes and how much memory it needs, in real Edge at 6x CPU slowdown: the
// measurement behind MAX_SALE_LINES (src/export/exportScreen.js). It only prints, so it runs only when it is asked for:
//   EXPORT_BIG=1000,5000,20000 [EXPORT_BIG_LOOK=plain] [EXPORT_BIG_LINES=1] node --test tests/exportBigShopEdge.test.js
// Each size is that many sales of 3 lines each (or EXPORT_BIG_LINES) over 200 days, built with no limit.
const SIZES = (process.env.EXPORT_BIG ?? "").split(",").filter(Boolean).map(Number);
const LINES = Number(process.env.EXPORT_BIG_LINES ?? 3);
const LOOK = process.env.EXPORT_BIG_LOOK ?? "green";
const skip = !browser ? "no Chrome or Edge found (set HEADER_TEST_BROWSER)" : SIZES.length === 0 ? "a measurement: set EXPORT_BIG to the numbers of sales" : false;

// In the page (put there as text, so it uses nothing from outside itself).
async function seedSales(count, linesOfEach) {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const database = (await import("./src/db/db.js")).currentShopDatabase();
  const today = new Date().setHours(0, 0, 0, 0);
  const envelope = { shopId, deviceId: "seed-device", actorId: "u-1", v: 1 };
  const idOf = (kind, index) => `0190aaaa-000${kind}-7000-8000-${String(index).padStart(12, "0")}`;
  const names = ["Rice, local 5 kg", "Sardines in tomato", "Washing soap", "Cooking oil 1 litre", "Milk powder tin"];
  await database.products.bulkAdd(Array.from({ length: 200 }, (_, index) => ({
    ...envelope, id: idOf(1, index), name: `${names[index % 5]} ${index}`, category: "Food", active: true, trackStock: false, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, createdAt: today, updatedAt: today
  })));
  await database.transactions.bulkAdd(Array.from({ length: count }, (_, index) => {
    const createdAt = new Date(today - Math.floor((index * 200) / count) * 86_400_000 + 43_200_000).setHours(8, index % 60, index % 60, index % 1000);
    const lines = Array.from({ length: linesOfEach }, (_, offset) => {
      const item = (index * 3 + offset) % 200;
      return { productId: idOf(1, item), name: `${names[item % 5]} ${item}`, unit: "piece", quantityMilli: 1000, unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300 };
    });
    return {
      ...envelope, id: idOf(2, index), type: "sale", createdAt, updatedAt: createdAt, amountPesewas: 1500, total_amount: 1500, payment_method: "cash", paymentType: "split",
      cashReceivedPesewas: 1000, momoReceivedPesewas: 500, customer_name: "", customer_phone: "", items_json: JSON.stringify(lines), note: ""
    };
  }));
}

// The file is not saved: its size and the moment it is handed over are kept instead.
const HOOK = `
  const { exportScreen } = await import("./src/export/exportScreen.js");
  const { buildMyMoneyPeriod } = await import("./src/pos/myMoneyPeriod.js");
  URL.createObjectURL = (blob) => { window.__file = { size: blob.size, at: performance.now() }; return "about:blank#file"; };
  HTMLAnchorElement.prototype.click = () => {};
  const key = (back) => { const day = new Date(); day.setDate(day.getDate() - back); return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-"); };
  window.__export = () => {
    const start = performance.now();
    window.__file = null;
    window.__result = null;
    const period = buildMyMoneyPeriod("custom", new Date(), { from: key(365), to: key(0) });
    exportScreen({ screen: "whatSells", format: "xlsx", look: ${JSON.stringify(LOOK)}, period, maxLines: Infinity })
      .then(() => { window.__result = { seconds: (window.__file.at - start) / 1000, bytes: window.__file.size }; }, (error) => { window.__result = { failed: String(error) }; });
  };`;

// The heap as the browser counts it. This one question is answered in the middle of a long piece of work too.
async function heap(app) {
  const { metrics } = await app.send("Performance.getMetrics");
  return metrics.find(({ name }) => name === "JSHeapUsedSize").value;
}
const MB = (bytes) => (bytes / 1024 / 1024).toFixed(1);

for (const size of SIZES) {
  test(`Excel of What sells, ${size} sales of ${LINES} lines, look ${LOOK} (timed at 6x slowdown)`, { skip, timeout: 900_000 }, async (t) => {
    await withEdgeApp({ seeds: { big: `await (${seedSales})(${size}, ${LINES});` }, env: ENV, eachLoad: HOOK }, async (app) => {
      await app.send("Performance.enable");
      await app.open("big", 390, 844);
      await app.openMenu();
      await app.click("^More details");
      await app.click("^What sells$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-export-buttons]")`), "the screen");
      await sleep(1_500);
      await app.send("HeapProfiler.collectGarbage");
      const before = await heap(app);
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      await app.evaluate("(window.__export(), true)");
      let highest = before;
      let samples = 0;
      let done = null;
      const finished = waitFor(() => app.evaluate("window.__result"), "the file", 800_000).then((result) => { done = result; });
      while (!done) {
        highest = Math.max(highest, await heap(app));
        samples += 1;
        await sleep(50);
      }
      await finished;
      t.diagnostic(`${size} sales, ${size * LINES} lines, ${LOOK}: ${done.failed ?? `${done.seconds.toFixed(1)} s, file ${MB(done.bytes)} MB`}; memory ${MB(before)} MB before, ${MB(highest)} MB at most (${samples} looks)`);
    });
  });
}
if (SIZES.length === 0) test("Excel of a big shop", { skip }, () => {});
