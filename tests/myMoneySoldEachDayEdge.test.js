import assert from "node:assert/strict";
import { test } from "node:test";
import { formatWeekdayDayMonth } from "../src/lib/formatDate.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// M2b item 3 in real Edge at 340, 768 and 1280: Sold each day comes before Where the money went and
// Sales by seller (phone); on wide it is full width in its own row, then the two cards. Nothing
// overflows, the thin bars of a 31-day range fit at 340 with a gap, and a tap at the top of the first
// and of the last column picks that day.

// Sales on the first day of a 31-day range ending today, in the middle and today; today also a sale by a
// seller this phone has no name for (Another person), so Sales by seller is drawn; spending, so Where
// the money went has rows.
const SEEDS = { money: `await setPreference("posSetupCompleted", true);
  const at = (back) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
  const put = (id, back, amount, soldBy) => db.transactions.put({ id, type: "sale", amountPesewas: amount, total_amount: amount, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: amount, momoReceivedPesewas: 0, items_json: "[]", createdAt: at(back), updatedAt: at(back), soldBy });
  await recordCashSale({ amountPesewas: 1234500 });
  await put("another-person", 0, 2500, "seller-not-on-this-phone");
  await put("first-day", 30, 98765400);
  await put("middle", 15, 300);
  await recordExpense({ amountPesewas: 1500, paidAmountPesewas: 1500, category: "transport", paidWith: "cash" });` };

// The 31 days up to today, as the date fields want them.
const SET_RANGE = `(() => {
  const key = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const from = new Date(); from.setDate(from.getDate() - 30);
  const set = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); };
  set(document.querySelector("[data-range-from]"), key(from));
  set(document.querySelector("[data-range-to]"), key(new Date()));
  return true;
})()`;

const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const card = document.querySelector("[data-card=sold-each-day]");
  const chart = card.querySelector("[data-chart]");
  const columns = chart ? [...chart.querySelectorAll("[data-day]")] : [];
  const order = ["sold-each-day", "where-money-went", "sales-by-seller"].map((name) => { const el = document.querySelector("[data-card=" + name + "]"); return el ? box(el) : null; });
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    card: box(card), cardScroll: card.scrollWidth, cardClient: card.clientWidth,
    chart: chart ? { ...box(chart), scroll: chart.scrollWidth, client: chart.clientWidth, kind: chart.dataset.columns } : null,
    columns: columns.map((el) => ({ day: el.dataset.day, ...box(el), bar: box(el.querySelector("[data-bar]")) })),
    labels: [...card.querySelectorAll("[data-day-labels] span")].map(box),
    toggle: box(card.querySelector("[data-list-toggle]")),
    toggleBorder: ["Top", "Right", "Bottom", "Left"].map((side) => parseFloat(getComputedStyle(card.querySelector("[data-list-toggle]"))["border" + side + "Width"])),
    readout: (card.querySelector("[data-day-readout]") || {}).textContent || "",
    order, grid: document.querySelector("[data-my-money-2]") ? box(document.querySelector("[data-my-money-2]")) : null
  };
})()`;

function checkFits(m, at) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
  assert.ok(m.card.left >= -0.5 && m.card.right <= m.innerWidth + 0.5, `${at}: the card is inside the screen`);
  assert.ok(m.cardScroll <= m.cardClient + 0.5, `${at}: nothing overflows the card`);
  assert.ok(m.chart.scroll <= m.chart.client + 0.5, `${at}: nothing overflows the chart`);
  for (const column of m.columns) {
    assert.ok(column.left >= m.chart.left - 0.5 && column.right <= m.chart.right + 0.5, `${at}: ${column.day} is inside the chart`);
    assert.ok(Math.abs(column.height - m.chart.height) <= 2.5, `${at}: ${column.day} has a hit area of the full chart height`);
    assert.ok(column.bar.width > 0, `${at}: ${column.day} has a bar or a line`);
  }
  for (let index = 1; index < m.columns.length; index += 1) {
    assert.ok(m.columns[index].bar.left - m.columns[index - 1].bar.right >= 1.9, `${at}: at least 2px between bars ${index - 1} and ${index}`);
  }
  for (const label of m.labels) assert.ok(label.left >= m.card.left - 0.5 && label.right <= m.card.right + 0.5, `${at}: a day label is inside the card`);
  checkTextRow(m, `${at}: Show as a list`);
}

function checkTextRow(m, at) {
  assert.ok(Math.abs(m.toggle.height - 48) <= 0.5, `${at} is ${m.toggle.height}px high`);
  assert.deepEqual(m.toggleBorder, [0, 0, 0, 0], `${at} has no border`);
}

// A real tap (mouse press and release) at the top of a column, far above its bar.
async function tapTopOf(app, index) {
  await app.evaluate(`[...document.querySelectorAll("[data-card=sold-each-day] [data-day]")].at(${index}).scrollIntoView({ block: "center" }), true`);
  await sleep(150);
  const point = await app.evaluate(`(() => {
    const columns = document.querySelectorAll("[data-card=sold-each-day] [data-day]");
    const el = columns[${index < 0 ? "columns.length - 1" : index}];
    const r = el.getBoundingClientRect();
    return { x: ${index === 0 ? "r.left + 1" : "r.right - 1"}, y: r.top + 3, day: el.dataset.day };
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(150);
  return point.day;
}

test("Sold each day: phone order and wide row, nothing overflows at 340, 768 and 1280, thin 31-day bars fit, a tap on the first and last bar picks that day", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [768, 1024], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("money", width, height);
      await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=where-money-went]") && !!document.querySelector("[data-card=sales-by-seller]")`), `${at}: My money 2 cards`);

      // Today: no card (sweep_30b point 52, 24 Dec 2026); from 1024px the card with the day's own row. Never a chart.
      assert.equal(await app.evaluate(`!!document.querySelector("[data-card=sold-each-day]")`), width >= 1024, `${at}: Sold each day for Today`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-card=sold-each-day] [data-chart]")`), false, `${at}: no chart for Today`);

      // This week: 7 columns.
      await app.click("^This week$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-card=sold-each-day] [data-day]").length === 7`), `${at}: the week chart`);
      await sleep(300);
      let m = await app.evaluate(MEASURE);
      assert.equal(m.chart.kind, "week");
      checkFits(m, `${at} week`);
      const [sold, where, sellers] = m.order;
      if (width >= 1024) {
        assert.ok(sold.bottom <= where.top && Math.abs(where.top - sellers.top) <= 1, `${at}: Sold each day in its own row, then the two cards`);
        assert.ok(Math.abs(sold.left - m.grid.left) <= 1 && Math.abs(sold.right - m.grid.right) <= 1, `${at}: Sold each day is full width`);
      } else {
        // V2-5b (layout_v2 point 10, screen 33 REGROUPED): Where the money went is in Money; Sold each day, then Sales by seller, are in Sales.
        assert.equal(m.grid, null, `${at}: the phone has no My money 2 wrapper`);
        assert.ok(where.bottom <= sold.top && sold.bottom <= sellers.top, `${at}: Where the money went (Money), then Sold each day, Sales by seller (Sales)`);
      }

      // A 31-day range: thin columns that fit.
      await app.click("^Other dates$");
      await app.click("^Pick dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-dates]")`), `${at}: the date fields`);
      await app.evaluate(SET_RANGE);
      await sleep(150);
      await app.click("^Show these dates$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-card=sold-each-day] [data-day]").length === 31`), `${at}: the 31-day chart`);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      assert.equal(m.chart.kind, "thin");
      checkFits(m, `${at} 31 days`);

      for (const index of [0, -1]) {
        const day = await tapTopOf(app, index);
        m = await app.evaluate(MEASURE);
        assert.equal(day, index === 0 ? m.columns[0].day : m.columns.at(-1).day);
        assert.ok(m.readout.startsWith(`${formatWeekdayDayMonth(day)}, `), `${at}: the tap picked ${day} (${m.readout})`);
      }

      // The way back from the list view is the same text row.
      await app.click("^Show as a list$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-card=sold-each-day] [data-chart]")`), `${at}: the list view`);
      checkTextRow(await app.evaluate(MEASURE), `${at}: Show as a chart`);
    }
  });
});
