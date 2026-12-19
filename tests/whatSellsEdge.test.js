import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// What sells in real Edge, 340px and wide: My money, More details, What sells, and Back all the way. Then one
// timing of both lists in a large shop (printed, never asserted). A long name and long amounts, so anything that
// can run out of a row does. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: 12 bottles at 999,999.00, 3 pieces of Soap at 2.00, 1.50 Other amount. Came 60 days ago and not sold
// since: 1,234.5 kg of a long named item (last sold 40 days ago) and 7 Tea (never sold).
async function seedSales(name) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  const ago = (days) => now - days * 86_400_000;
  const counted = (itemName, unit, pricePesewas) => createProduct({ name: itemName, pricePesewas, stock: { trackStock: true, unit, countedQuantityMilli: null } });
  const deliver = (item, quantityMilli, days) => recordStockArrived({ lines: [{ productId: item.id, quantityMilli, unitCostPesewas: 100 }], now: ago(days) });
  const line = (item, unit, units, price) => ({ productId: item.id, name: item.name, unit, quantityMilli: units * 1000, unitPricePesewas: price, total_amount: units * price });
  const sell = (attemptId, at, saleItems) => recordCashSale({ amountPesewas: saleItems.reduce((sum, { total_amount }) => sum + total_amount, 0), attemptId, now: at, saleItems });
  const rice = await counted(name, "bottle", 99_999_900);
  const soap = await counted("Soap", "piece", 200);
  const beans = await counted(name + " Beans", "kg", 500);
  const tea = await counted("Tea", "piece", 500);
  await deliver(rice, 20_000, 60);
  await deliver(soap, 20_000, 60);
  await deliver(beans, 1_235_500, 60);
  await deliver(tea, 7_000, 60);
  await sell("edge-1", ago(40), [line(beans, "kg", 1, 500)]);
  await sell("edge-2", now, [line(rice, "bottle", 12, 99_999_900), line(soap, "piece", 3, 200), { productId: null, name: "Other amount", subtitle: "From Sell", unit: "piece", quantityMilli: 1000, unitPricePesewas: 150, total_amount: 150 }]);
}
const BEST = [[NAME, "Sold 12 bottles", "Sales ₵11,999,988.00"], ["Soap", "Sold 3", "Sales ₵6.00"], ["Sales with no item", "₵1.50"]];
const daysAgo = (days) => {
  const date = new Date(Date.now() - days * 86_400_000);
  return [date.getDate(), date.getMonth() + 1].map((number) => String(number).padStart(2, "0")).concat(date.getFullYear()).join("/");
};
const slow = () => [["Tea", "7 left", "Never sold"], [`${NAME} Beans`, "1234.5 kg left", `Last sold ${daysAgo(40)}`]];

// The page (`main`): its lists and controls, and what is outside the screen, outside its row or too small.
const PAGE = (ready) => `(() => {
  const main = document.querySelector("main");
  if (!main || !(${ready})) return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, bottom: r.bottom }; };
  const leaves = [...main.querySelectorAll("*")].filter((el) => el.offsetParent && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && !el.closest("[data-periods], [data-other-dates]"));
  const rows = [...main.querySelectorAll("[data-what-sells-row]")];
  const list = (name) => [...main.querySelectorAll('[data-what-sells-list="' + name + '"] [data-what-sells-row]')].map((row) => [...row.querySelectorAll("[data-row-name], [data-row-fact]")].map(text));
  const nav = document.querySelector("[data-side-nav]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    title: text(main.querySelector("h1")),
    best: list("best"), slow: list("slow"),
    rows: rows.map((row) => ({ height: box(row).height, lines: new Set([...row.querySelectorAll("[data-row-fact]")].map((el) => Math.round(box(el).top))).size })),
    buttons: [...main.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ text: text(b) || b.getAttribute("aria-label"), ...box(b) })),
    outside: leaves.filter((el) => { const r = box(el); return r.left < (nav ? box(nav).right : 0) - 0.5 || r.right > innerWidth + 0.5; }).map(text),
    outsideRow: rows.flatMap((row) => { const own = box(row); return [...row.querySelectorAll("*")].filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5; }).map(text); }),
    small: leaves.filter((el) => { const size = parseFloat(getComputedStyle(el).fontSize); return size < 17 && !(size === 15 && text(el) === "Biggest first"); }).map(text)
  };
})()`;

async function checkPage(app, ready, at) {
  const page = await waitFor(() => app.evaluate(PAGE(ready)), at);
  assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
  assert.deepEqual(page.outside, [], `${at}: nothing outside the screen`);
  assert.deepEqual(page.outsideRow, [], `${at}: nothing outside its row`);
  assert.deepEqual(page.small, [], `${at}: no text under 17px but the helper line`);
  return page;
}

// The three period buttons: each one's width, text size, lines and the free space on each side of its word.
const PERIODS = `(() => {
  const buttons = [...document.querySelectorAll("main [data-periods] button")];
  if (buttons.length !== 3 || document.fonts.status !== "loaded") return null;
  return buttons.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const word = range.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    return {
      text: el.textContent, width: own.width, size: getComputedStyle(el).fontSize,
      lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
      free: Math.min(word.left - own.left - el.clientLeft, own.right - el.clientLeft - word.right),
      over: el.scrollWidth - el.clientWidth
    };
  });
})()`;

// 340px: 17px, one line, three equal buttons, 4px or more free on each side of the longest word.
async function checkPeriods(app, t, screen) {
  const buttons = await waitFor(() => app.evaluate(PERIODS), `340: the periods of ${screen}`);
  t.diagnostic(`${screen} at 340px: ${buttons.map((b) => `${b.text} button ${b.width.toFixed(2)}px, free ${b.free.toFixed(2)}px each side`).join("; ")}`);
  for (const b of buttons) {
    assert.equal(b.size, "17px", `${screen}: ${b.text}`);
    assert.equal(b.lines, 1, `${screen}: ${b.text} on one line`);
    assert.ok(b.over <= 0, `${screen}: ${b.text} does not overflow`);
    assert.ok(Math.abs(b.width - buttons[0].width) < 1, `${screen}: equal widths`);
    assert.ok(b.free >= 4, `${screen}: ${b.text} has 4px or more free on each side (${b.free})`);
  }
}

test("My money, More details, What sells and Back in Edge at 340, 800 and 1280", { skip, timeout: 300_000 }, async (t) => {
  const seeds = { sales: `await (${seedSales})(${JSON.stringify(NAME)});` };
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("sales", width, height);
      await app.tab("Money");
      if (width === 340) await checkPeriods(app, t, "My money");
      await waitFor(() => app.evaluate(`(() => {
        const row = document.querySelector("[data-more-details-row]");
        if (!row) return false;
        row.scrollIntoView({ block: "center" });
        row.click();
        return true;
      })()`), `${at}: the More details row`);
      const list = await checkPage(app, `document.querySelectorAll("[data-details-group]").length === 2`, `${at}: the list`);
      assert.deepEqual(list.buttons.map(({ text }) => text), ["Back", "What sells", "Stock"], at);
      for (const button of list.buttons.slice(1)) assert.ok(button.height >= 56, `${at}: ${button.text} is 56px or taller (${button.height})`);

      await app.click("^What sells$");
      const page = await checkPage(app, `document.querySelectorAll("[data-what-sells-row]").length === 5`, `${at}: both lists`);
      await shot(`what-sells-${width}`);
      if (width === 340) {
        await checkPeriods(app, t, "What sells");
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`(() => {
          const row = document.querySelector('[data-details-group="HowMyStockFared"]');
          row?.click();
          return !!row;
        })()`), `${at}: the Stock row`);
        await checkPeriods(app, t, "Stock");
        await app.click("^Back$");
        await app.click("^What sells$");
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-what-sells-row]").length === 5`), `${at}: both lists again`);
      }
      assert.equal(page.title, "What sells", at);
      assert.deepEqual(page.best, BEST, at);
      assert.deepEqual(page.slow, slow(), at);
      for (const row of page.rows) {
        assert.ok(row.height >= 48, `${at}: a row is 48px or taller (${row.height})`);
        if (width > 340) assert.equal(row.lines, 1, `${at}: the facts of a row are on one line`);
      }
      for (const button of page.buttons) {
        const least = ["Today", "This week", "This month"].includes(button.text) ? 44 : 48;
        assert.ok(button.height >= least, `${at}: ${button.text} is ${least}px or taller (${button.height})`);
        if (width > 340) assert.ok(button.width <= 420, `${at}: ${button.text} is not stretched (${button.width})`);
      }
      for (const title of ["More details", "My money"]) {
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent.trim() === ${JSON.stringify(title)}`), `${at}: Back to ${title}`);
      }
    }
  });
});

// 25 items never sold, so Not sold in 30 days has three pages.
async function seedPages() {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  for (let number = 1; number <= 25; number += 1) {
    const item = await createProduct({ name: `Item ${number}`, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 1000, unitCostPesewas: 100 }], now: Date.now() - 40 * 86_400_000 });
  }
}

test("Show more in Edge at 340px: 48px or taller, the page does not move, the focus stays in the list", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { pages: `await (${seedPages})();` }, env: ENV }, async (app) => {
    await app.open("pages", 340, 640);
    await app.tab("Money");
    await waitFor(() => app.evaluate(`(() => {
      const row = document.querySelector("[data-more-details-row]");
      row?.click();
      return !!row;
    })()`), "the More details row");
    await app.click("^What sells$");
    const state = (rows) => waitFor(() => app.evaluate(`(() => {
      const list = document.querySelector('[data-what-sells-list="slow"]');
      const rows = [...(list?.querySelectorAll("[data-what-sells-row]") ?? [])];
      if (rows.length !== ${rows}) return null;
      const button = list.querySelector("[data-show-more]");
      const box = button?.getBoundingClientRect();
      const focused = document.activeElement;
      return {
        button: box && { height: box.height, width: box.width, left: box.left, right: box.right, top: box.top },
        scroll: [...document.querySelectorAll("*")].reduce((sum, el) => sum + el.scrollTop, 0),
        focused: focused === button ? "button" : rows.indexOf(focused),
        scrollWidth: document.documentElement.scrollWidth, innerWidth
      };
    })()`), `${rows} rows`);
    const tap = () => app.evaluate(`(() => {
      const button = document.querySelector('[data-what-sells-list="slow"] [data-show-more]');
      button.scrollIntoView({ block: "center" });
      button.focus();
      return [...document.querySelectorAll("*")].reduce((sum, el) => sum + el.scrollTop, 0);
    })()`).then(async (scroll) => {
      await app.evaluate(`document.activeElement.click()`);
      return scroll;
    });
    for (const [shown, after] of [[10, 20], [20, 25]]) {
      const before = await state(shown);
      assert.ok(before.button.height >= 48, `the button is 48px or taller (${before.button.height})`);
      assert.ok(before.button.width <= 240 && before.button.left >= 0 && before.button.right <= before.innerWidth, `the button fits (${before.button.width})`);
      assert.ok(before.scrollWidth <= before.innerWidth, "no sideways scroll");
      const scroll = await tap();
      const next = await state(after);
      assert.ok(Math.abs(next.scroll - scroll) <= 1, `${after}: the page does not move (${scroll} to ${next.scroll})`);
      if (after < 25) assert.equal(next.focused, "button", `${after}: the focus stays on the button`);
      else {
        assert.equal(next.button, undefined, "no button once every row shows");
        assert.equal(next.focused, shown, "the focus is on the first row just added");
      }
    }
  });
});

// 20,000 sales of 3 lines over 200 days, 200 items, 2,000 deliveries (as stockFaredEdge). The sales are of the
// first 150 items only, so 50 items were never sold.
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
    ...envelope, id: `stock-${index}`, productId: `item-${index % 200}`, kind: "in", signedQuantityMilli: 60_000, unitCostPesewas: 300,
    createdAt: dayStart((9 - Math.floor(index / 200)) * 22), note: ""
  }));
  const transactions = Array.from({ length: 20_000 }, (_, index) => {
    const createdAt = dayStart(199 - Math.floor(index / 100)) + (1 + (index % 100)) * 1_000;
    const lines = [0, 1, 2].map((offset) => ({
      productId: `item-${(index * 3 + offset) % 150}`, name: "Item", unit: "piece", quantityMilli: 1_000,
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

test("What sells of a large shop: both lists, then a month of Best sellers (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})();` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.shows("What sells");
    await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    // From a tap to the painted first page of each list: 150 items sold today, 50 items never sold.
    const timed = (tap) => app.evaluate(`new Promise((resolve) => {
      const count = (name) => document.querySelectorAll('[data-what-sells-list="' + name + '"] [data-what-sells-row]').length;
      const start = performance.now();
      const at = { best: null, slow: null };
      ${tap}
      const look = () => {
        const now = performance.now() - start;
        if (at.best === null && count("best") === 10) at.best = now;
        if (at.slow === null && count("slow") === 10) at.slow = now;
        if ((at.best !== null && at.slow !== null) || now > 60000) requestAnimationFrame(() => resolve(at));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    })`);
    const opened = [];
    const months = [];
    for (let run = 0; run < 3; run += 1) {
      opened.push(await timed(`document.querySelector('[data-details-group="WhatSells"]').click();`));
      // The rows of Today go first: the list says it is loading.
      months.push(await timed(`[...document.querySelectorAll("[data-periods] button")].at(-1).click();
        at.best = undefined;
        const gone = () => { if (count("best") === 0) at.best = null; else requestAnimationFrame(gone); };
        requestAnimationFrame(gone);`));
      await app.click("^Back$");
      await app.shows("What sells");
    }
    await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    for (const { best, slow: notSold } of opened) assert.ok(best !== null && notSold !== null, "both lists were drawn");
    for (const { best } of months) assert.ok(best > 0, "the month was drawn");
    const list = (times, name) => times.map((time) => Math.round(time[name])).join(", ");
    t.diagnostic(`What sells, 200 items, 20,000 sales, 2,000 deliveries, CPU 6x slower: Best sellers (Today) after ${list(opened, "best")} ms; Not sold in 30 days after ${list(opened, "slow")} ms; Best sellers of This month after ${list(months, "best")} ms`);
  });
});
