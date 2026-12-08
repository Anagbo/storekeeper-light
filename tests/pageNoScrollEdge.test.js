import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// M2e in real Edge at 360, 768, 1280 and 1900: the app fits the window and only its own areas scroll.
// The page itself never scrolls (no taller or wider document, and wheeling past the end of the app's
// scroll area leaves window.scrollY at 0) on My money with Sold each day drawn, Home, Items and Settings.
// Before the fix the screen-reader day list of Sold each day (visually hidden, position absolute) had no
// positioned ancestor, so it sat below the window and made the whole page taller.

// A month of sales by two sellers, so Sold each day, Where the money went and Sales by seller are drawn.
const SEEDS = { money: `await setPreference("posSetupCompleted", true);
  const at = (back) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
  const put = (id, back, amount, soldBy) => db.transactions.put({ id, type: "sale", amountPesewas: amount, total_amount: amount, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: amount, momoReceivedPesewas: 0, items_json: "[]", createdAt: at(back), updatedAt: at(back), soldBy });
  await recordCashSale({ amountPesewas: 1234500 });
  for (let back = 0; back < 31; back += 1) await put("sale-" + back, back, 1000 + back * 37, back % 3 ? "seller-a" : "seller-b");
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

const PAGE = `({ scrollHeight: document.documentElement.scrollHeight, scrollWidth: document.documentElement.scrollWidth, innerHeight, innerWidth, scrollX, scrollY })`;

// Scrolls every scroll area of the app to its end, then wheels further down and right in the middle of
// the window (a real wheel, which chains to the page when the page can scroll).
async function scrollPastTheEnd(app) {
  await app.evaluate(`(() => { for (const el of document.querySelectorAll("body *")) { const cs = getComputedStyle(el); if (/auto|scroll/.test(cs.overflowY)) el.scrollTop = el.scrollHeight; if (/auto|scroll/.test(cs.overflowX)) el.scrollLeft = el.scrollWidth; } return true; })()`);
  const { x, y } = await app.evaluate(`({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) })`);
  for (let turn = 0; turn < 4; turn += 1) {
    await app.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 400, deltaY: 800 });
    await sleep(100);
  }
  await sleep(300);
}

async function checkPage(app, at) {
  const before = await app.evaluate(PAGE);
  assert.ok(before.scrollHeight <= before.innerHeight, `${at}: the page is not taller than the window (${before.scrollHeight} > ${before.innerHeight})`);
  assert.ok(before.scrollWidth <= before.innerWidth, `${at}: the page is not wider than the window (${before.scrollWidth} > ${before.innerWidth})`);
  await scrollPastTheEnd(app);
  const after = await app.evaluate(PAGE);
  assert.equal(after.scrollY, 0, `${at}: the page did not scroll down`);
  assert.equal(after.scrollX, 0, `${at}: the page did not scroll sideways`);
}

async function go(app, width, screen) {
  await app.steps(width < 768 ? ["^Open menu$", `^${screen}`] : [`^${screen}$`]);
}

test("The page never scrolls: My money with Sold each day, Home, Items and Settings at 360, 768, 1280 and 1900", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[360, 740], [768, 1024], [1280, 720], [1900, 870]]) {
      const at = `${width}x${height}`;

      await app.open("money", width, height);
      await go(app, width, "My money");
      await app.click("^Other dates$");
      await app.click("^Pick dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-dates]")`), `${at}: the date fields`);
      await app.evaluate(SET_RANGE);
      await sleep(150);
      await app.click("^Show these dates$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-card=sold-each-day] [data-day]").length === 31 && !!document.querySelector("[data-card=sales-by-seller]")`), `${at}: My money 2 cards with the chart`);
      await sleep(300);
      await checkPage(app, `${at} My money`);

      for (const screen of ["Home", "Items", "Settings"]) {
        await app.open("money", width, height);
        await go(app, width, screen);
        await sleep(300);
        await checkPage(app, `${at} ${screen}`);
      }
    }
  });
});
