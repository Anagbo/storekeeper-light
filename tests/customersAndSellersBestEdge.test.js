import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// The card Customers who paid you most (rules_global.group_c point 4) in real Edge: at 340px and wide with long
// names and amounts, then one timing in the large shop (printed, never asserted). SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: twelve customers who paid. The first has the longest amount, the second a name with nowhere to break.
async function seedCustomers() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const names = ["Akosua Frimpomaa Owusu-Ansah Boateng", "Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ...Array.from({ length: 10 }, (_, index) => `Customer ${index + 1}`)];
  const amounts = [999_999_900, 500_000_000];
  for (const [index, name] of names.entries()) {
    const amountPesewas = amounts[index] ?? 10_000 - index * 100;
    await recordCreditSale({ name, phone: index === 0 ? "0244000111" : "", amountPesewas, initialPaymentPesewas: amountPesewas, attemptId: `edge-${index}` });
  }
}

const PAGE = (count) => `(() => {
  const card = document.querySelector("main [data-customers-list]");
  if (!card || card.querySelectorAll("[data-customers-row]").length !== ${count} || !document.querySelector('[data-money-card="spending"] [data-nothing-spent]') || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => el.getBoundingClientRect();
  const own = box(card);
  const inside = [...card.querySelectorAll("*")];
  const leaves = inside.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const more = card.querySelector("[data-show-more]");
  const title = box(card.querySelector("h2"));
  const note = box(card.querySelector("[data-only-credit]"));
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, noteGap: note.top - title.bottom,
    bottom: own.bottom, right: own.right, spendingLeft: box(document.querySelector('[data-money-card="spending"]')).left, spendingTop: box(document.querySelector('[data-money-card="spending"]')).top,
    rows: [...card.querySelectorAll("[data-customers-row]")].map((row) => {
      const name = row.querySelector("[data-row-name]");
      const facts = [...row.querySelectorAll("[data-row-fact]")];
      return { name: text(name), height: box(row).height, nameHeight: box(name).height,
        // On the phone the last visit is a line under the name (column_headings point 10).
        facts: [...facts.map(text), ...[...row.querySelectorAll("[data-last-visit]")].map(text)],
        oneLine: facts.every((fact) => new Set([...fact.getClientRects()].map((r) => Math.round(r.top))).size === 1),
        beside: box(name).right <= box(facts[0]).left };
    }),
    more: more && { width: box(more).width, height: box(more).height },
    outside: inside.filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; }).map(text),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    phone: document.documentElement.outerHTML.replace(/\\s/g, "").includes("244000111")
  };
})()`;

test("the card in Edge at 340 and 1280: it fits with long names and amounts", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { customers: `await (${seedCustomers})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      await app.open("customers", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^Customers and sellers$");
      const at = `${width}px`;
      const check = async (count) => {
        const page = await waitFor(() => app.evaluate(PAGE(count)), `${at}: ${count} rows`);
        // Two frames painted later the amounts still stand: they do not go back to dots.
        const dots = await app.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelectorAll("[data-customers-list] [data-hidden-amount]").length))))`);
        assert.equal(dots, 0, `${at}: no dots with Hide amounts off`);
        if (SHOTS) {
          const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          writeFileSync(join(SHOTS, `best-customers-${width}-${count}.png`), Buffer.from(data, "base64"));
        }
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
        assert.deepEqual(page.outside, [], `${at}: nothing outside the card or cut`);
        assert.deepEqual(page.small, [], `${at}: no text under 17px`);
        assert.equal(page.phone, false, `${at}: no phone number in the page`);
        assert.ok(page.noteGap >= 0 && page.noteGap <= 8, `${at}: who is listed stands directly under the title (${page.noteGap})`);
        // rules_global.wide_v2 F (23 Dec 2026): two columns on wide, the customers left and the spending right.
        assert.ok(width === 1280 ? page.right < page.spendingLeft : page.bottom <= page.spendingTop, `${at}: above the spending card, wide at its left`);
        for (const row of page.rows) {
          assert.ok(row.height >= 43.5, `${at}: ${row.name} is a strip of 44px or taller (${row.height})`);
          assert.ok(row.oneLine, `${at}: the amount and the date of ${row.name} do not break`);
          // rules_global.column_headings (24 Dec 2026): in columns, so beside the name, in half a page too.
          assert.ok(row.beside, `${at}: the facts of ${row.name} beside the name`);
        }
        return page;
      };
      const first = await check(5);
      const date = await app.evaluate(`(() => { const d = new Date(); return [d.getDate(), d.getMonth() + 1].map((n) => String(n).padStart(2, "0")).join("/") + "/" + d.getFullYear(); })()`);
      const visit = width === 340 ? `Last visit ${date}` : date;
      assert.deepEqual(first.rows.slice(0, 3).map(({ name, facts }) => [name, ...facts]), [
        ["Akosua Frimpomaa Owusu-Ansah Boateng", "₵9,999,999.00", visit],
        ["Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "₵5,000,000.00", visit],
        ["Customer 1", "₵98.00", visit]
      ], at);
      if (width === 340) assert.ok(first.rows[1].nameHeight > first.rows[2].nameHeight * 1.5, `${at}: a long name wraps`);
      assert.ok(first.more.height >= 48 && (width === 340 || first.more.width <= 240), `${at}: Show more (${first.more.width} x ${first.more.height})`);
      await app.click("^Show more$");
      await check(10);
      await app.click("^Show more$");
      assert.equal((await check(12)).more, null, `${at}: no more to show`);
    }
  });
});

// Other dates, then the 366 days up to today (as whatSellsCardsEdge).
const pad = (number) => String(number).padStart(2, "0");
const daysBack = (days) => {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
async function fillLongRange(app) {
  await app.click("^Other dates$");
  await app.click("^Pick dates$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-dates]")`), "the date fields");
  for (const [field, value] of [["from", daysBack(365)], ["to", daysBack(0)]]) {
    await app.evaluate(`(() => {
      const el = document.querySelector("[data-range-${field}]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(() => app.evaluate(`document.querySelector("[data-range-${field}]").value === ${JSON.stringify(value)}`), `the ${field} date`);
  }
}

test("the cards of a large shop: This month, then 366 days (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})({ people: true });` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.click("^Customers and sellers$");
    const COUNTS = `{
      customers: () => document.querySelectorAll("[data-customers-list] [data-customers-row]").length,
      sellers: () => document.querySelectorAll('[data-money-card="sellers"] [data-seller-row]').length,
      spending: () => document.querySelectorAll('[data-money-card="spending"] [data-money-row]').length
    }`;
    await waitFor(() => app.evaluate(`Object.values(${COUNTS}).every((count) => count() > 0)`), "the cards of Today", 60_000);
    // From the tap to each card painted with the new period: its old content goes first (the loading line).
    const timed = (tap) => app.evaluate(`new Promise((resolve) => {
      const count = ${COUNTS};
      const gone = {};
      const at = {};
      const start = performance.now();
      ${tap}
      const look = () => {
        const now = performance.now() - start;
        for (const name of Object.keys(count)) {
          if (count[name]() === 0) gone[name] = true;
          else if (gone[name] && at[name] === undefined) at[name] = now;
        }
        if (Object.keys(at).length === 3 || now > 60000) requestAnimationFrame(() => resolve(at));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    })`);
    const period = (index) => `[...document.querySelectorAll("[data-periods] button")].at(${index}).click();`;
    const throttle = (rate) => app.send("Emulation.setCPUThrottlingRate", { rate });
    const months = [];
    const years = [];
    for (let run = 0; run < 3; run += 1) {
      await throttle(6);
      months.push(await timed(period(-1)));
      await throttle(1);
      await fillLongRange(app);
      await throttle(6);
      years.push(await timed(`document.querySelector("[data-show-dates]").click();`));
      await throttle(1);
      await timed(period(0));
    }
    const list = (times, name) => times.map((time) => Math.round(time[name])).join(", ");
    for (const [name, times] of [["This month", months], ["366 days", years]]) {
      for (const time of times) assert.deepEqual(Object.keys(time).sort(), ["customers", "sellers", "spending"], `${name}: every card was drawn`);
      t.diagnostic(`${name}, 22,800 sales and payments, CPU 6x slower: Customers who paid you most after ${list(times, "customers")} ms; Sales by seller after ${list(times, "sellers")} ms; Money spent after ${list(times, "spending")} ms`);
    }
  });
});
