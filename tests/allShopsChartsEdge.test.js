import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.all_shops_charts in real Edge with three shops: Sold each day summed and Sales by shop on My money
// while All shops is chosen, 340px and wide; then the timing with three shops of 20,000 sales (printed, never
// asserted) and how many times a shop database is opened. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: the open shop 10,000,000.00, Adum 2,500,000.00, Tema nothing.
async function seedThreeShops() {
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  const { createShopDatabase } = await import("./src/db/db.js");
  await shops.saveShopName("Kejetia shop");
  const adum = await shops.createShop("Adum Central Market Provisions and Cosmetics shop");
  const tema = await shops.createShop("Tema");
  await rememberShopAccounts([shopId, adum.id, tema.id], { userId: "u-1", role: "owner" }, { replace: true });
  const sold = (amount) => ({
    id: "0190aaaa-0000-7000-8000-0000000000a1", type: "sale", amountPesewas: amount, total_amount: amount, paymentType: "cash", payment_method: "cash",
    cashReceivedPesewas: amount, momoReceivedPesewas: 0, items_json: "[]", createdAt: Date.now(), updatedAt: Date.now()
  });
  await db.transactions.put(sold(1_000_000_000));
  const other = createShopDatabase(adum.id);
  await other.open();
  await other.transactions.put(sold(250_000_000));
  other.close();
}

// The large shop, open, and two more shops with the same 20,000 sales and 200 items.
async function seedTwoMoreLargeShops() {
  const shops = await import("./src/db/shops.js");
  const { createShopDatabase, currentShopDatabase } = await import("./src/db/db.js");
  const open = currentShopDatabase();
  const [first] = await shops.listShops();
  const products = await open.products.toArray();
  const transactions = await open.transactions.toArray();
  const ids = [first.id];
  for (const name of ["Adum", "Tema"]) {
    const { id } = await shops.createShop(name);
    const database = createShopDatabase(id);
    await database.open();
    await database.products.bulkAdd(products.map((row) => ({ ...row, shopId: id })));
    await database.transactions.bulkAdd(transactions.map((row) => ({ ...row, shopId: id })));
    database.close();
    ids.push(id);
  }
  await rememberShopAccounts(ids, { userId: "u-1", role: "owner" }, { replace: true });
}

const PAGE = `(() => {
  const daily = document.querySelector("main [data-card=sold-each-day]");
  const byShop = document.querySelector("main [data-card=sales-by-shop]");
  if (!daily || !byShop || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  // A part that starts below the end of another is on a second line (the dots of a hidden amount are smaller than ₵).
  const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el); const rects = [...range.getClientRects()]; return Math.max(...rects.map((r) => r.top)) < Math.min(...rects.map((r) => r.bottom)) ? 1 : 2; };
  const outside = (card) => { const own = box(card); return [...card.querySelectorAll("*")].filter((el) => !el.closest(".sr-only")).filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5; }).map((el) => el.outerHTML.slice(0, 120)); };
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    daily: box(daily), byShop: box(byShop), outside: [...outside(daily), ...outside(byShop)],
    profit: Math.max(...[...document.querySelectorAll("main [data-profit-block]")].map((el) => box(el).bottom)),
    columns: [...daily.querySelectorAll("[data-day]")].map((el) => box(el.querySelector("[data-bar]")).height),
    chart: daily.querySelector("[data-chart]") && box(daily.querySelector("[data-chart]")).height,
    toggle: daily.querySelector("[data-list-toggle]") && box(daily.querySelector("[data-list-toggle]")).height,
    listed: [...daily.querySelectorAll("[data-strips] [data-day-row]")].map((row) => text(row.lastElementChild)),
    rows: [...byShop.querySelectorAll("[data-shop-sales-row]")].map((row) => {
      const amount = row.querySelector("[data-row-fact]");
      const bar = row.querySelector("[data-bar]");
      const fill = bar && [...bar.children].find((part) => getComputedStyle(part).backgroundColor !== "rgba(0, 0, 0, 0)");
      return { name: text(row.firstElementChild.firstElementChild), amount: text(amount), amountLines: lines(amount), height: box(row).height, bar: bar && box(bar).width, barHeight: bar && box(bar).height, fill: fill ? box(fill).width : 0, colour: fill ? getComputedStyle(fill).backgroundColor : "" };
    }),
    total: text(byShop.querySelector("[data-row=shops-total]")), totalHeight: box(byShop.querySelector("[data-row=shops-total]")).height,
    hidden: [...document.querySelectorAll("main [data-amounts-hidden]")].length,
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: [...byShop.querySelectorAll("*")].filter((el) => !el.closest(".text-helper, [data-strips]") &&[...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())).map((el) => ({ text: text(el), size: parseFloat(getComputedStyle(el).fontSize) })).filter(({ size }) => size < 17),
    digits: /\\d\\.\\d\\d/.test(document.querySelector("main").innerText)
  };
})()`;
const GREEN = "rgb(3, 84, 63)";

test("three shops in Edge at 340 and 1280: both cards fit, the days and the shops add up, Hide amounts", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { three: `await (${seedThreeShops})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      await app.open("three", width, height);
      await app.tab("Money");
      await app.click("^This week$");
      await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
      await app.click("^All shops$");
      const look = async (state, ready) => {
        const at = `${width}px, ${state}`;
        const page = await waitFor(() => app.evaluate(PAGE).then((next) => next && ready(next) && next), at);
        if (SHOTS) {
          // The visible part only: a picture of the whole page resizes the window, and the app starts again.
          for (const name of ["sold-each-day", "sales-by-shop"]) {
            await app.evaluate(`document.querySelector("[data-card=${name}]").scrollIntoView({ block: "center" })`);
            const { data } = await app.send("Page.captureScreenshot", { format: "png" });
            writeFileSync(join(SHOTS, `${name}-${width}-${state}.png`), Buffer.from(data, "base64"));
          }
        }
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
        assert.deepEqual(page.outside, [], `${at}: nothing outside its card`);
        assert.ok(page.profit <= page.daily.top && page.daily.bottom <= page.byShop.top, `${at}: the profit cards, Sold each day, Sales by shop`);
        for (const { text, size } of page.small) assert.ok(size === 15 && /^(Biggest first|Amounts are hidden)$/.test(text), `${at}: ${text} is ${size}px`);
        for (const row of page.rows) {
          assert.ok(row.height >= 44, `${at}: ${row.name} is a strip of 44px or taller (${row.height})`);
          assert.equal(row.amountLines, 1, `${at}: ${row.amount} on one line`);
        }
        assert.ok(page.totalHeight >= 48, at);
        return page;
      };
      const shown = await look("amounts", (page) => page.rows.length === 3 && page.columns.length === 7 && page.digits);
      assert.deepEqual(shown.rows.map(({ name, amount }) => [name, amount]), [
        ["Kejetia shop", "₵10,000,000.00"], ["Adum Central Market Provisions and Cosmetics shop", "₵2,500,000.00"], ["Tema", "₵0.00"]
      ]);
      assert.equal(shown.total, "Total₵12,500,000.00");
      const [first, second, none] = shown.rows;
      assert.ok(Math.abs(first.fill - first.bar) <= 1 && Math.abs(second.fill - second.bar / 4) <= 1, `${width}: ${first.fill} and ${second.fill} of ${first.bar}`);
      assert.equal(none.fill, 0, `${width}: no bar for no sales`);
      assert.deepEqual([first.colour, second.colour, first.barHeight], [GREEN, GREEN, 8]);
      assert.equal(shown.columns.filter((bar) => bar > 2.5).length, 1, `${width}: one day with sales`);
      assert.ok(Math.abs(Math.max(...shown.columns) - (shown.chart - 2)) <= 1, `${width}: the biggest day is the full height`);
      assert.ok(shown.toggle >= 48);
      if (width === 1280) assert.ok(shown.byShop.width <= 640.5 && shown.daily.width > 800, `${width}: ${shown.byShop.width} and ${shown.daily.width}`);

      await app.evaluate(`document.querySelector("[data-card=sold-each-day] [data-list-toggle]").click()`);
      // Five days first (rules_global.list_limit), then the whole week.
      await look("list, five days", (page) => page.listed.length === 5);
      await app.evaluate(`document.querySelector("[data-card=sold-each-day] [data-show-more]").click()`);
      const listed = await look("list", (page) => page.listed.length === 7);
      assert.deepEqual(listed.listed.filter((amount) => amount !== "₵0.00"), ["₵12,500,000.00"], `${width}: the days add up to the Total`);

      await app.click("Hide amounts|Show amounts");
      const hidden = await look("hidden", (page) => !page.digits);
      assert.deepEqual([hidden.hidden, hidden.columns.length, hidden.listed.length, hidden.chart], [2, 0, 0, null], `${width}: no chart and no list`);
      assert.deepEqual(hidden.rows.map(({ bar }) => bar), [null, null, null], `${width}: no bars`);
      assert.equal(hidden.rows[2].name, "Tema");
    }
  });
});

// Every opening of a shop's database, by name (Dexie's own check that a database exists opens it too).
const COUNT_OPENS = `
  window.__opened = [];
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...rest) { window.__opened.push(name); return open.call(this, name, ...rest); };
`;

test("three shops of 20,000 sales each (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  const seed = `await (${seedLargeShop})(); await (${seedTwoMoreLargeShops})();`;
  await withEdgeApp({ seeds: { large: seed }, env: ENV, eachLoad: COUNT_OPENS }, async (app) => {
    await app.open("large", 390, 844);
    await app.tab("Money");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-dropdown]")`), "the shop dropdown");
    // From the tap to both cards painted with the new figures: the old ones go first (the loading line, or the open
    // shop's own page, which has no Sales by shop).
    const timed = async (tap) => {
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      const result = await app.evaluate(`new Promise((resolve) => {
        // Sales by shop is the last card; Today has no Sold each day (sweep_30b point 52, 24 Dec 2026).
        const drawn = () => !!document.querySelector("[data-card=sales-by-shop]");
        let gone = !drawn();
        window.__opened = [];
        const start = performance.now();
        ${tap}
        const look = () => {
          const now = performance.now() - start;
          if (!drawn()) gone = true;
          if ((gone && drawn()) || now > 120000) requestAnimationFrame(() => resolve({ ms: drawn() ? now : null, opened: window.__opened.filter((name) => name.startsWith("storekeeper-shop-")).length, total: document.querySelector("[data-row=shops-total]")?.textContent ?? "" }));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })`);
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      assert.ok(result.ms !== null, "both cards were drawn");
      return result;
    };
    // "all", or "shop": the open shop, by the name the button shows before All shops is chosen.
    // React draws the list in a microtask after the click, so the option is pressed in the one queued after it.
    const openName = await app.evaluate(`document.querySelector("[data-shop-current]").textContent`);
    const segment = (name) => `document.querySelector("[data-shop-dropdown]").click();
        queueMicrotask(() => [...document.querySelectorAll("[data-shop-option]")].find((option) => option.textContent.trim() === ${JSON.stringify(name === "all" ? "All shops" : openName)}).click());`;
    const pad = (number) => String(number).padStart(2, "0");
    const key = (daysBack) => {
      const now = new Date();
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack);
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const longRange = async () => {
      await app.click("^Other dates$");
      await app.click("^Pick dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-dates]")`), "the date fields");
      for (const [field, value] of [["from", key(365)], ["to", key(0)]]) {
        await app.evaluate(`(() => {
          const el = document.querySelector("[data-range-${field}]");
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
          el.dispatchEvent(new Event("input", { bubbles: true }));
        })()`);
        await waitFor(() => app.evaluate(`document.querySelector("[data-range-${field}]").value === ${JSON.stringify(value)}`), `the ${field} date`);
      }
    };
    const times = { "Today, from the tap on All shops": [], "This month": [], "366 days, all 60,000 sales": [] };
    const [today, month, year] = Object.values(times);
    for (let run = 0; run < 3; run += 1) {
      today.push(await timed(segment("all")));
      month.push(await timed(`[...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "This month").click();`));
      await longRange();
      year.push(await timed(`document.querySelector("[data-show-dates]").click();`));
      // The open shop first, then Today: All shops then has no figures of Today yet, and no read of it is running.
      await app.evaluate(segment("shop"));
      await app.click("^Today$");
      await waitFor(() => app.evaluate(`document.querySelector("[data-block=money-left] p")?.textContent.trim() === "Money left today"`), "Today", 60_000);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-all-shops-rows]") && !!document.querySelector("[data-tiles]")`), "the open shop's page of Today", 60_000);
    }
    // 60,000 sales of 15.00.
    for (const { total } of year) assert.match(total, /900,000\.00/);
    for (const [name, runs] of Object.entries(times)) {
      t.diagnostic(`${name}: three shops, CPU 6x slower: both cards after ${runs.map(({ ms }) => Math.round(ms)).join(", ")} ms; a shop database was opened ${runs.map(({ opened }) => opened).join(", ")} times`);
    }
  });
});
