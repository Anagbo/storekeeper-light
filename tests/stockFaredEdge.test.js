import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// How my stock fared in real Edge, 340px and wide: the bottom of My money, More details, Stock, a row, the item's
// Deliveries, and Back all the way. Then one timing of the Stock screen in a large shop (printed, never asserted).
// A long name and long amounts, so anything that can run out of a row does. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: 12 bottles arrive and all are sold at a profit; then 12 arrive at a loss, 5 sold and 4 damaged; 3 found.
async function seedStock(name) {
  const { recordStockArrived, recordStockAdjust, recordStockCount } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const midnight = new Date().setHours(0, 0, 0, 0);
  const at = (second) => midnight + second * 1000;
  const item = await createProduct({ name, pricePesewas: 99_999_900, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
  const deliver = (second, units, unitCostPesewas) => recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: at(second) });
  const sell = (second, units) => recordCashSale({
    amountPesewas: units * 99_999_900, attemptId: `edge-${second}`, now: at(second),
    saleItems: [{ productId: item.id, name, unit: "bottle", quantityMilli: units * 1000, unitPricePesewas: 99_999_900, total_amount: units * 99_999_900 }]
  });
  await deliver(1, 12, 99_000_000);
  await sell(2, 9);
  await sell(3, 3);
  await deliver(4, 12, 100_500_000);
  await sell(5, 5);
  await recordStockAdjust({ productId: item.id, signedQuantityMilli: -4000, reason: "damaged", now: at(6) });
  await recordStockCount({ productId: item.id, countedQuantityMilli: 6000, now: at(7) });
}
const ROWS = [
  ["Sold 5 bottles", "Lost 4 bottles", "Left 3 bottles", "Sales ₵4,999,995.00", "Profit −₵25,005.00"],
  ["Sold 12 bottles", "Left 0 bottles", "Sales ₵11,999,988.00", "Profit ₵119,988.00", "Days to sell out 0"]
];

// The page (`main`): its controls and texts, and what is outside the screen or too small.
const PAGE = (ready) => `(() => {
  const main = document.querySelector("main");
  if (!main || !(${ready})) return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height, bottom: r.bottom }; };
  const leaves = [...main.querySelectorAll("*")].filter((el) => el.offsetParent && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && !el.closest("[data-periods], [data-other-dates]"));
  const rows = [...main.querySelectorAll("[data-stock-row]")];
  const nav = document.querySelector("[data-side-nav]");
  // From 1024px a table (rules_global.column_headings point 7): each figure with the word of its heading before it.
  const heads = [...main.querySelectorAll("[data-stock-table] [data-column-heads] th")].map(text).slice(3);
  const lines = (row) => heads.length
    ? [...row.closest("tr").querySelectorAll("[data-row-fact]")].slice(2).map((cell, index) => text(cell) && heads[index] + " " + text(cell)).filter(Boolean)
    : [...row.querySelectorAll("[data-stock-row-line]")].map(text);
  return {
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    title: text(main.querySelector("h1")),
    rows: rows.map(lines),
    buttons: [...main.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ text: text(b) || b.getAttribute("aria-label"), ...box(b) })),
    outside: leaves.filter((el) => { const r = box(el); return r.left < (nav ? box(nav).right : 0) - 0.5 || r.right > innerWidth + 0.5; }).map(text),
    outsideRow: rows.flatMap((row) => { const own = box(row); return [...row.querySelectorAll("*")].filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5; }).map(text); }),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text)
  };
})()`;

async function checkPage(app, ready, at) {
  const page = await waitFor(() => app.evaluate(PAGE(ready)), at);
  assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
  assert.deepEqual(page.outside, [], `${at}: nothing outside the screen`);
  assert.deepEqual(page.outsideRow, [], `${at}: nothing outside its row`);
  assert.deepEqual(page.small, [], `${at}: no text under 17px`);
  return page;
}

const tap = (app, selector, what) => waitFor(() => app.evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el || !el.offsetParent) return false;
  el.scrollIntoView({ block: "center" });
  el.click();
  return true;
})()`), what);

test("My money, More details, Stock, a row, Deliveries and Back in Edge at 340, 800 and 1280", { skip, timeout: 300_000 }, async () => {
  const seeds = { stock: `await (${seedStock})(${JSON.stringify(NAME)});` };
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("stock", width, height);
      await app.tab("Money");
      const row = await waitFor(() => app.evaluate(`(() => {
        const row = document.querySelector("[data-more-details-row]");
        if (!row) return null;
        row.scrollIntoView({ block: "end" });
        const r = row.getBoundingClientRect();
        const bar = document.querySelector("[data-tab-bar]");
        const below = [...document.querySelectorAll("main *")].filter((el) => el.offsetParent && el.getBoundingClientRect().top >= r.bottom).length;
        return { left: r.left, right: r.right, width: r.width, height: r.height, bottom: r.bottom, end: bar ? bar.getBoundingClientRect().top : innerHeight, below };
      })()`), `${at}: the More details row`);
      await shot(`money-${width}`);
      assert.ok(row.height >= 56, `${at}: the row is 56px or taller (${row.height})`);
      assert.ok(row.left >= 0 && row.right <= width, `${at}: the row is inside the screen`);
      assert.ok(row.bottom <= row.end + 1, `${at}: the row can be scrolled above the bottom bar`);
      assert.equal(row.below, 0, `${at}: nothing is under it`);
      if (width > 340) assert.ok(row.width <= 420, `${at}: the row is not stretched (${row.width})`);

      await tap(app, "[data-more-details-row]", `${at}: More details`);
      const list = await checkPage(app, `document.querySelector("[data-details-group]")`, `${at}: the list`);
      await shot(`details-${width}`);
      assert.equal(list.title, "More details", at);
      assert.deepEqual(list.buttons.map(({ text }) => text), ["Back", "What sells", "Stock", "Customers and sellers"], at);

      await app.click("^Stock$");
      const stock = await checkPage(app, `document.querySelectorAll("[data-stock-row]").length === 2`, `${at}: the two deliveries`);
      await shot(`stock-${width}`);
      assert.equal(stock.title, "Stock", at);
      // The table has no column for the days to sell out.
      assert.deepEqual(stock.rows, width === 1280 ? ROWS.map((row) => row.filter((text) => !text.startsWith("Days"))) : ROWS, at);
      for (const button of stock.buttons) {
        const least = ["Today", "This week", "This month"].includes(button.text) ? 44 : 48;
        assert.ok(button.height >= least, `${at}: ${button.text} is ${least}px or taller (${button.height})`);
        // rules_global.wide_v2 F (23 Dec 2026): the page is wide. From 1024px a delivery is one of two columns; at 800 it
        // is the page's one column (676px beside the rail).
        if (width > 340) assert.ok(button.width <= (width === 1280 ? 600 : 680), `${at}: ${button.text} stays in its column (${button.width})`);
      }

      await tap(app, "[data-stock-row]", `${at}: the first row`);
      const item = await checkPage(app, `document.querySelectorAll("[data-delivery]").length === 2 && document.querySelector("[data-stock-group]")`, `${at}: the item's Deliveries`);
      await shot(`item-${width}`);
      assert.equal(item.title, "Deliveries", at);
      for (const title of ["Stock", "More details", "My money"]) {
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent.trim() === ${JSON.stringify(title)}`), `${at}: Back to ${title}`);
        if (title === "Stock") await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-row]").length === 2`), `${at}: the same deliveries after Back`);
      }
      if (width === 340) await app.openMenu();
      const menuRow = await waitFor(() => app.evaluate(`(() => {
        const row = document.querySelector('[data-account-row="MoreDetails"], [data-side-row="MoreDetails"]');
        if (!row) return null;
        const r = row.getBoundingClientRect();
        const inside = [...row.querySelectorAll("*")].every((el) => { const b = el.getBoundingClientRect(); return b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.bottom <= r.bottom + 0.5; });
        const nav = document.querySelector("[data-side-scroll]");
        return { height: r.height, inside, sideways: !!nav && nav.offsetHeight - nav.clientHeight > 1, cut: [...row.querySelectorAll("span")].some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === "hidden") };
      })()`), `${at}: the Menu row`);
      await shot(`menu-${width}`);
      // The phone's Menu row keeps its 54px; the sidebar and rail rows are 48px (rules_global.wide_v2 A).
      const least = width === 340 ? 54 : 48;
      assert.ok(menuRow.height >= least, `${at}: the Menu row is ${least}px or taller (${menuRow.height})`);
      assert.equal(menuRow.sideways, false, `${at}: no sideways scroll bar in the rail or sidebar`);
      assert.ok(menuRow.inside && !menuRow.cut, `${at}: its words are inside it and not cut`);
    }
  });
});

// The shop of stockBatchesLoaderEdge (20,000 sales, 60,000 lines, 200 items, 2,000 deliveries), with its last
// 200 deliveries today: the screen opens on Today with 200 deliveries, 5 rows at a time (rules_global.list_limit).
async function seedLargeShop() {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const database = currentShopDatabase();
  const day = 86_400_000;
  const today = new Date().setHours(0, 0, 0, 0);
  const dayStart = (daysBack) => new Date(today - daysBack * day + day / 2).setHours(0, 0, 0, 0);
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const stockEvents = Array.from({ length: 2_000 }, (_, index) => ({
    ...envelope, id: `stock-${index}`, productId: `item-${index % 200}`, kind: "in", signedQuantityMilli: 50_000, unitCostPesewas: 300 + (index % 7),
    createdAt: dayStart((9 - Math.floor(index / 200)) * 22), note: ""
  }));
  const transactions = Array.from({ length: 20_000 }, (_, index) => {
    const createdAt = dayStart(200 - Math.floor(index / 100)) + (1 + (index % 100)) * 60_000;
    const lines = [0, 1, 2].map((offset) => ({
      productId: `item-${(index * 3 + offset) % 200}`, name: "Item", unit: "piece", quantityMilli: 1_000,
      unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300, stockBeforeMilli: 250_000, soldBelowZero: false
    }));
    return {
      ...envelope, id: `sale-${index}`, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1_500, momoReceivedPesewas: 0, customer_name: "", customer_phone: "",
      items_json: JSON.stringify(lines), note: ""
    };
  });
  const products = Array.from({ length: 200 }, (_, index) => ({
    ...envelope, id: `item-${index}`, name: `Item ${index + 1}`, active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 200_000, createdAt: dayStart(201), updatedAt: dayStart(201)
  }));
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(transactions);
    await database.stockEvents.bulkAdd(stockEvents);
  });
}

test("the Stock screen of a large shop opens on the first 10 of its 200 deliveries of today (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})();` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.shows("Stock");
    await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    const times = [];
    for (let run = 0; run < 3; run += 1) {
      // From the tap to the painted loading line, and to the painted rows.
      const time = await app.evaluate(`new Promise((resolve) => {
        const start = performance.now();
        let loading = null;
        document.querySelector('[data-details-group="HowMyStockFared"]').click();
        const look = () => {
          if (loading === null && document.querySelector("main [role=status]")) loading = performance.now() - start;
          if (document.querySelectorAll("[data-stock-row]").length === 5) requestAnimationFrame(() => resolve({ loading, rows: performance.now() - start }));
          else if (performance.now() - start > 60000) resolve({ loading, rows: null });
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })`);
      assert.notEqual(time.rows, null, "the first 5 rows");
      assert.notEqual(time.loading, null, "the loading line came first");
      times.push(time);
      await app.click("^Back$");
      await app.shows("Stock");
    }
    await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    t.diagnostic(`Stock screen, 200 items, 20,000 sales, 2,000 deliveries, CPU 6x slower: rows after ${times.map(({ rows }) => Math.round(rows)).join(", ")} ms; loading line after ${times.map(({ loading }) => Math.round(loading)).join(", ")} ms`);
  });
});
