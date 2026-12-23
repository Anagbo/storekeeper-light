import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// The card Busiest days and hours of What sells (rules_global.busiest_times) in real Edge, 340px and wide; then one
// timing in the large shop (printed, never asserted). SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// In the 8 whole weeks before this one: 1,200 sales on the last Wednesday at 17:00, 300 on the Saturday before it at
// 08:00, one on each other weekday of the first week but Sunday, at 12:00.
async function seedSales() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const time = (daysBack, hour) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - daysBack, hour).getTime();
  let number = 0;
  const sales = (count, createdAt) => Array.from({ length: count }, () => {
    number += 1;
    return {
      id: `sale-${number}`, shopId, deviceId: "seed-device", actorId: "u-1", v: 1, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 500, total_amount: 500, payment_method: "cash", paymentType: "cash", cashReceivedPesewas: 500, momoReceivedPesewas: 0,
      customer_name: "", customer_phone: "", items_json: "[]", note: ""
    };
  });
  await db.transactions.bulkAdd([
    ...sales(1_200, time(5, 17)), ...sales(300, time(9, 8)), ...[56, 55, 53, 52].flatMap((daysBack) => sales(1, time(daysBack, 12)))
  ]);
}

const PAGE = `(() => {
  const card = document.querySelector("main [data-busiest]");
  if (!card || card.querySelectorAll("[data-busiest-chart]").length !== 2 || document.fonts.status !== "loaded" || document.querySelector('main [role="status"]')) return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const seen = [...card.querySelectorAll("*")].filter((el) => !el.closest(".sr-only"));
  const own = box(card);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, page: document.documentElement.scrollHeight, inner: innerHeight, card: own,
    lists: [...document.querySelectorAll("main [data-what-sells-list]")].map((list) => box(list).bottom),
    charts: [...card.querySelectorAll("[data-busiest-chart]")].map((part) => ({
      ...box(part),
      columns: [...part.querySelectorAll("[data-day]")].map((column) => ({ ...box(column), bar: box(column.querySelector("[data-bar]")), colour: getComputedStyle(column.querySelector("[data-bar]")).backgroundColor })),
      chart: part.querySelector("[data-chart]") && box(part.querySelector("[data-chart]")),
      labels: [...part.querySelectorAll("[data-day-labels] > span")].filter((label) => text(label)).map((label) => {
        const range = document.createRange();
        let words = label;
        while (words.firstChild) words = words.firstChild;
        range.selectNodeContents(words);
        const r = range.getBoundingClientRect();
        return { text: text(label), left: r.left, right: r.right, lines: range.getClientRects().length };
      }),
      readout: part.querySelector("[data-day-readout]") && text(part.querySelector("[data-day-readout]")),
      rows: [...part.querySelectorAll("[data-day-list]:not(.sr-only) [data-day-row]")].map((row) => ({ text: [...row.children].map(text).join(" "), height: box(row).height })),
      toggle: { text: text(part.querySelector("[data-list-toggle]")), height: box(part.querySelector("[data-list-toggle]")).height }
    })),
    outside: seen.filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5; }).map((el) => el.outerHTML.slice(0, 120)),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: seen.filter((el) => !el.closest(".text-helper") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 17).map(text)
  };
})()`;
const GREEN = "rgb(3, 84, 63)";
const GREY = "rgb(148, 163, 184)";

test("the card in Edge at 340, 800 and 1280: both charts and both lists fit, a tap reads a column", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { sales: `await (${seedSales})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      await app.open("sales", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^What sells$");
      const look = async (state, ready = () => true) => {
        const at = `${width}px, ${state}`;
        const page = await waitFor(() => app.evaluate(PAGE).then((next) => next && ready(next) && next), at);
        if (SHOTS) {
          await app.evaluate(`document.querySelector("main [data-busiest]").scrollIntoView({ block: "start" })`);
          const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          writeFileSync(join(SHOTS, `busiest-${width}-${state.replaceAll(" ", "-")}.png`), Buffer.from(data, "base64"));
        }
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
        assert.deepEqual(page.outside, [], `${at}: nothing outside the card`);
        assert.deepEqual(page.small, [], `${at}: no text under 17px`);
        assert.ok(page.card.top >= page.lists[1], `${at}: after Not sold in 30 days`);
        for (const { toggle } of page.charts) assert.ok(toggle.height >= 48, `${at}: ${toggle.text} is 48px or taller`);
        return page;
      };
      const charts = await look("charts");
      const [days, hours] = charts.charts;
      if (width === 1280) assert.ok(Math.abs(days.top - hours.top) < 1 && days.right < hours.left, `${width}: side by side`);
      else assert.ok(days.bottom <= hours.top, `${width}: one under the other`);
      assert.deepEqual([days.columns.length, hours.columns.length], [7, 24]);
      for (const part of [days, hours]) {
        const most = Math.max(...part.columns.map(({ bar }) => bar.height));
        for (const column of part.columns) {
          assert.ok(column.height >= part.chart.height - 2.5, `${width}: the whole height takes the tap`);
          assert.ok(column.bar.bottom <= part.chart.bottom && column.bar.width >= 4, `${width}: a bar that can be seen (${column.bar.width})`);
          assert.equal(column.colour, column.bar.height <= 2.5 ? GREY : GREEN);
        }
        assert.ok(Math.abs(most - (part.chart.height - 2)) <= 1, `${width}: the biggest is the full height`);
        for (const label of part.labels) assert.equal(label.lines, 1, `${width}: ${label.text} on one line`);
        part.labels.slice(1).forEach((label, index) => assert.ok(part.labels[index].right < label.left, `${width}: ${label.text} does not touch the one before it`));
      }
      assert.deepEqual(days.labels.map(({ text }) => text), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
      assert.deepEqual(hours.labels.map(({ text }) => text), ["00", "12", "23"]);
      // 1,200 on Wednesday, 300 on Saturday, 1 on the others but Sunday.
      const heights = days.columns.map(({ bar }) => bar.height);
      assert.ok(Math.abs(heights[5] - heights[2] / 4) <= 1 && heights[6] === 2, `${width}: ${heights}`);

      // A real tap on the 17:00 column, near its top.
      const target = await app.evaluate(`(() => {
        const column = document.querySelector('[data-busiest-chart="hours"] [data-day="17:00"]');
        column.scrollIntoView({ block: "center" });
        const r = column.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + 10 };
      })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, ...target, button: "left", clickCount: 1 });
      const picked = await look("an hour picked", (page) => page.charts[1].readout !== "Tap a bar to see an hour");
      assert.deepEqual(picked.charts.map(({ readout }) => readout), ["Tap a bar to see a day", "17:00, 1200 sales"]);

      await app.evaluate(`document.querySelectorAll("main [data-busiest] [data-list-toggle]").forEach((button) => button.click())`);
      const lists = await look("lists", (page) => page.charts.every(({ rows }) => rows.length > 0));
      // rules_global.list_limit: the list a person reads shows five rows first.
      assert.deepEqual(lists.charts.map(({ rows }) => rows.length), [5, 5]);
      assert.deepEqual(lists.charts[0].rows.map(({ text }) => text), ["Mon 1 sale", "Tue 1 sale", "Wed 1200 sales", "Thu 1 sale", "Fri 1 sale"]);
      for (const row of lists.charts.flatMap(({ rows }) => rows)) assert.ok(row.height >= 48, `${width}: ${row.text} is 48px or taller`);
    }
  });
});

test("the card in a large shop (timed at 6x slowdown)", { skip, timeout: 300_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})();` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    const times = [];
    for (let run = 0; run < 3; run += 1) {
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main [data-details-group]")].length > 0 || [...document.querySelectorAll("main button")].some((b) => b.textContent.trim().startsWith("What sells"))`), "More details");
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      // From the tap on What sells to each part painted.
      times.push(await app.evaluate(`new Promise((resolve) => {
        const parts = {
          before: '[data-money-card="before"] [data-money-line]',
          best: '[data-what-sells-list="best"] [data-what-sells-row]',
          slow: '[data-what-sells-list="slow"] [data-what-sells-row]',
          busiest: "[data-busiest-chart]"
        };
        const at = {};
        const start = performance.now();
        [...document.querySelectorAll("main button")].find((b) => b.textContent.trim().startsWith("What sells")).click();
        const look = () => {
          const now = performance.now() - start;
          for (const [name, selector] of Object.entries(parts)) if (at[name] === undefined && document.querySelector(selector)) at[name] = now;
          if (Object.keys(at).length === 4 || now > 60000) requestAnimationFrame(() => resolve(at));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })`));
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await app.click("^Back$");
    }
    for (const time of times) assert.deepEqual(Object.keys(time).sort(), ["before", "best", "busiest", "slow"], "everything was drawn");
    const list = (name) => times.map((time) => Math.round(time[name])).join(", ");
    t.diagnostic(`20,000 sales (5,600 in the 8 weeks), CPU 6x slower, from the tap on What sells: Busiest days and hours after ${list("busiest")} ms; Against the period before after ${list("before")} ms; Best sellers after ${list("best")} ms; Not sold in 30 days after ${list("slow")} ms`);
  });
});
