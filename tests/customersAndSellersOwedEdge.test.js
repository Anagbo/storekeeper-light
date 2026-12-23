import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// The card Who owes you, by how long (rules_global.group_c point 5) in real Edge: at 340px and wide with long names
// and amounts, then one timing in the large shop (printed, never asserted). SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Twelve people who owe, three in each band. The first has the longest amount, the second a name with nowhere to
// break.
async function seedOwing() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const names = ["Akosua Frimpomaa Owusu-Ansah Boateng", "Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ...Array.from({ length: 10 }, (_, index) => `Customer ${index + 1}`)];
  const amounts = [999_999_900, 500_000_000];
  const today = new Date();
  const noon = (daysBack) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack, 12).getTime();
  for (const [index, name] of names.entries()) {
    await recordCreditSale({
      name, phone: index === 0 ? "0244000111" : "", amountPesewas: amounts[index] ?? 10_000 - index * 100,
      attemptId: `edge-${index}`, now: noon([120, 45, 15, 3][Math.floor(index / 3)])
    });
  }
  // The third person’s record goes: their ₵98.00 has no date, and stays under More than 90 days.
  const { currentShopDatabase } = await import("./src/db/db.js");
  const records = currentShopDatabase().transactions;
  await records.delete((await records.toArray()).find((record) => record.signedAmountPesewas === 9_800).id);
}

const PAGE = (count) => `(() => {
  const card = document.querySelector("main [data-owed-age-list]");
  if (!card || card.querySelectorAll("[data-owed-age-row]").length !== ${count} || !document.querySelector("[data-customers-list] [data-empty-hint]") || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => el.getBoundingClientRect();
  const own = box(card);
  const inside = [...card.querySelectorAll("*")];
  const leaves = inside.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const more = card.querySelector("[data-show-more]");
  const rows = [...card.querySelectorAll("[data-owed-age-row]")];
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    noteGap: box(card.querySelector("[data-oldest-first]")).top - box(card.querySelector("h2")).bottom,
    bottom: own.bottom, nextTop: box(document.querySelector("[data-customers-list]")).top,
    total: text(card.querySelector("[data-owed-age-total]")),
    bands: [...card.querySelectorAll("[data-owed-age-group] h3")].map(text),
    rows: rows.map((row) => {
      const name = row.querySelector("[data-row-name]");
      const facts = [...row.querySelectorAll("[data-row-fact]")];
      return { name: text(name), height: box(row).height, nameHeight: box(name).height, facts: facts.map(text),
        oneLine: facts.every((fact) => new Set([...fact.getClientRects()].map((r) => Math.round(r.top))).size === 1),
        beside: box(name).right <= box(facts[0]).left };
    }),
    focused: rows.indexOf(document.activeElement),
    more: more && { width: box(more).width, height: box(more).height },
    outside: inside.filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; }).map(text),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    dots: card.querySelectorAll("[data-hidden-amount]").length,
    noDate: [...card.querySelectorAll("[data-no-date]")].map(text),
    phone: document.documentElement.outerHTML.replace(/\\s/g, "").includes("244000111")
  };
})()`;

test("the card in Edge at 340 and 1280: it fits with long names and amounts", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { owing: `await (${seedOwing})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      await app.open("owing", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^Customers and sellers$");
      const at = `${width}px`;
      const check = async (count) => {
        // Two frames painted later the amounts still stand: they do not go back to dots.
        await waitFor(() => app.evaluate(PAGE(count)), `${at}: ${count} rows`);
        await app.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
        const page = await app.evaluate(PAGE(count));
        if (SHOTS) {
          const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          writeFileSync(join(SHOTS, `owed-by-age-${width}-${count}.png`), Buffer.from(data, "base64"));
        }
        assert.equal(page.dots, 0, `${at}: no dots with Hide amounts off`);
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
        assert.deepEqual(page.outside, [], `${at}: nothing outside the card or cut`);
        assert.deepEqual(page.small, [], `${at}: no text under 17px`);
        assert.equal(page.phone, false, `${at}: no phone number in the page`);
        assert.ok(page.noteGap >= 0 && page.noteGap <= 8, `${at}: the line about payments stands directly under the title (${page.noteGap})`);
        assert.ok(page.bottom <= page.nextTop, `${at}: above Customers who paid you most`);
        assert.deepEqual(page.noDate, ["Some money has no date. It is shown under More than 90 days."], at);
        assert.equal(page.total, "Still owed to you now ₵15,000,934.00", at);
        assert.deepEqual(page.bands, ["More than 90 days ₵15,000,097.00", "31 to 90 days ₵288.00", "8 to 30 days ₵279.00", "7 days or less ₵270.00"], at);
        for (const row of page.rows) {
          assert.ok(row.height >= 48, `${at}: ${row.name} is 48px or taller (${row.height})`);
          assert.ok(row.oneLine, `${at}: the amount and the date of ${row.name} do not break`);
          // rules_global.wide_v2 F (23 Dec 2026): in a card of half the page the facts are under the name.
          if (width === 1280) assert.ok(!row.beside, `${at}: the facts of ${row.name} under the name`);
        }
        return page;
      };
      const first = await check(5);
      const since = await app.evaluate(`(() => { const now = new Date(); const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 120); return [d.getDate(), d.getMonth() + 1].map((n) => String(n).padStart(2, "0")).join("/") + "/" + d.getFullYear(); })()`);
      assert.deepEqual(first.rows.slice(0, 3).map(({ name, facts }) => [name, ...facts]), [
        ["Akosua Frimpomaa Owusu-Ansah Boateng", "₵9,999,999.00", `Owing since ${since}`],
        ["Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "₵5,000,000.00", `Owing since ${since}`],
        ["Customer 1", "₵98.00"]
      ], at);
      if (width === 340) assert.ok(first.rows[1].nameHeight > first.rows[2].nameHeight * 1.5, `${at}: a long name wraps`);
      assert.ok(first.more.height >= 48 && (width === 340 || first.more.width <= 240), `${at}: Show more (${first.more.width} x ${first.more.height})`);
      await app.click("^Show more$");
      await check(10);
      await app.click("^Show more$");
      const all = await check(12);
      assert.equal(all.more, null, `${at}: no more to show`);
      assert.equal(all.focused, 10, `${at}: the focus is on the first row just added`);
    }
  });
});

test("2,000 customers who owe: the first card, then the others (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})({ people: true, moreDebtors: 1600 });` }, env: ENV }, async (app) => {
    const times = [];
    for (let run = 0; run < 3; run += 1) {
      await app.open("large", 390, 844);
      await app.openMenu();
      await app.click("^More details");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((el) => /^Customers and sellers/.test(el.textContent.trim()))`), "the row of the screen");
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      // From the tap on the row to each card painted with its figures, the period being Today; then This month.
      times.push(await app.evaluate(`new Promise((resolve) => {
        const ready = {
          owed: () => document.querySelectorAll("[data-owed-age-row]").length === 5,
          customers: () => !!document.querySelector("[data-customers-list] :is([data-customers-row], [data-empty-hint])"),
          sellers: () => !!document.querySelector('[data-money-card="sellers"] [data-seller-row]'),
          spending: () => !!document.querySelector('[data-money-card="spending"] :is([data-money-row], [data-nothing-spent])')
        };
        const at = {};
        const start = performance.now();
        [...document.querySelectorAll("main button")].find((el) => /^Customers and sellers/.test(el.textContent.trim())).click();
        const look = () => {
          const now = performance.now() - start;
          for (const name of Object.keys(ready)) if (at[name] === undefined && ready[name]()) at[name] = now;
          if (Object.keys(at).length === 4 || now > 60000) requestAnimationFrame(() => resolve(at));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })`));
      const month = await app.evaluate(`new Promise((resolve) => {
        const count = {
          customers: () => document.querySelectorAll("[data-customers-row]").length,
          sellers: () => document.querySelectorAll("[data-seller-row]").length,
          spending: () => document.querySelectorAll('[data-money-card="spending"] [data-money-row]').length
        };
        const gone = {};
        const at = {};
        let owedLeft = false;
        const start = performance.now();
        [...document.querySelectorAll("[data-periods] button")].at(-1).click();
        const look = () => {
          const now = performance.now() - start;
          if (document.querySelectorAll("[data-owed-age-row]").length !== 5) owedLeft = true;
          for (const name of Object.keys(count)) {
            if (count[name]() === 0) gone[name] = true;
            else if (gone[name] && at[name] === undefined) at[name] = now;
          }
          if (Object.keys(at).length === 3 || now > 60000) requestAnimationFrame(() => resolve({ ...at, owedLeft }));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })`);
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      assert.equal(month.owedLeft, false, "the first card stays as it is when the period changes");
      times.at(-1).month = month;
      // By hand: 400 x 70.00 and 1,600 x 45.00.
      const total = await app.evaluate(`document.querySelector("[data-owed-age-total]").textContent.replace(/\\s+/g, " ").trim()`);
      assert.equal(total, "Still owed to you now ₵100,000.00");
    }
    const list = (pick) => times.map((time) => Math.round(pick(time))).join(", ");
    for (const time of times) {
      assert.deepEqual(Object.keys(time).sort(), ["customers", "month", "owed", "sellers", "spending"], "every card was drawn");
      assert.deepEqual(Object.keys(time.month).sort(), ["customers", "owedLeft", "sellers", "spending"], "every card of the month was drawn");
    }
    t.diagnostic(`Opening the screen (Today), 2,000 customers who owe, 29,200 sales and payments, CPU 6x slower: Who owes you after ${list((time) => time.owed)} ms; Customers who paid you most after ${list((time) => time.customers)} ms; Sales by seller after ${list((time) => time.sellers)} ms; Money spent after ${list((time) => time.spending)} ms`);
    t.diagnostic(`This month: Who owes you does not change; Customers who paid you most after ${list((time) => time.month.customers)} ms; Sales by seller after ${list((time) => time.month.sellers)} ms; Money spent after ${list((time) => time.month.spending)} ms`);
  });
});
