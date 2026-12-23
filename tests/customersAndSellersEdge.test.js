import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// Customers and sellers (rules_global.group_c) in real Edge: the spending card at 340px and wide with long
// amounts, then one timing in the large shop (printed, never asserted). SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: 9,999,999.00 rent and 5,000,000.00 transport. Yesterday, at its first moment: 4,000,000.00 rent.
async function seedSpending() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const yesterday = new Date(new Date().setHours(0, 0, 0, 0));
  yesterday.setDate(yesterday.getDate() - 1);
  const spend = (amountPesewas, category, now) => recordExpense({ amountPesewas, paidAmountPesewas: amountPesewas, category, paidWith: "cash", now });
  await spend(999_999_900, "rent");
  await spend(500_000_000, "transport");
  await spend(400_000_000, "rent", yesterday.getTime());
}

const PAGE = `(() => {
  const card = document.querySelector('main [data-money-card="spending"]');
  if (!card || card.querySelectorAll("[data-money-line]").length !== 6 || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const own = box(card);
  const inside = [...card.querySelectorAll("*")];
  const leaves = inside.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, width: own.width,
    lines: [...card.querySelectorAll("[data-money-line]")].map((line) => {
      const amount = line.querySelector("strong");
      const bar = line.querySelector("[data-bar]");
      const fill = bar && bar.children.length > 1 ? bar.firstElementChild : null;
      return { amount: text(amount), height: box(line).height, amountLines: new Set([...amount.getClientRects()].map((r) => Math.round(r.top))).size,
        barHeight: bar ? box(bar).height : null, colour: fill && getComputedStyle(fill).backgroundColor };
    }),
    outside: inside.filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; }).map(text),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    buttons: [...document.querySelectorAll("main button")].filter((b) => b.offsetParent && !b.closest("[data-periods]")).map((b) => ({ name: b.getAttribute("aria-label") || text(b), height: box(b).height }))
  };
})()`;
const BROWN = "rgb(146, 64, 14)";
const GREY = "rgb(100, 116, 139)";

test("the spending card in Edge at 340 and 1280: it fits with long amounts", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { spending: `await (${seedSpending})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      await app.open("spending", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^Customers and sellers$");
      const at = `${width}px`;
      const page = await waitFor(() => app.evaluate(PAGE), at);
      if (SHOTS) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
        writeFileSync(join(SHOTS, `customers-${width}.png`), Buffer.from(data, "base64"));
      }
      assert.deepEqual(page.lines.map(({ amount }) => amount), ["₵9,999,999.00", "₵4,000,000.00", "₵5,000,000.00", "₵0.00", "₵14,999,999.00", "₵4,000,000.00"], at);
      assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
      assert.deepEqual(page.outside, [], `${at}: nothing outside the card or cut`);
      assert.deepEqual(page.small, [], `${at}: no text under 17px`);
      for (const { name, height: tall } of page.buttons) assert.ok(tall >= 48, `${at}: ${name} is 48px or taller (${tall})`);
      for (const line of page.lines) {
        assert.ok(line.height >= 48, `${at}: ${line.amount} is 48px or taller (${line.height})`);
        assert.equal(line.amountLines, 1, `${at}: ${line.amount} on one line`);
      }
      assert.deepEqual(page.lines.map(({ barHeight }) => barHeight), [8, 8, 8, 8, null, null], at);
      assert.deepEqual(page.lines.map(({ colour }) => colour), [BROWN, GREY, BROWN, null, null, null], at);
      // Wide: the card is one column of two, not stretched across the page.
      if (width === 1280) assert.ok(page.width < 640, `${at}: half the page (${page.width})`);
    }
  });
});

test("the spending card of a large shop: This month (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})({ people: true });` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.click("^Customers and sellers$");
    const rows = `document.querySelectorAll('[data-money-card="spending"] [data-money-row]').length`;
    // rules_global.list_limit: 5 of the 6 categories, then Total (it was 6 and Total).
    await waitFor(() => app.evaluate(`${rows} === 6`), "the card of Today", 60_000);
    // From the tap to the card painted with the new period: its old content goes first (the loading line).
    const timed = (tap) => app.evaluate(`new Promise((resolve) => {
      let gone = false;
      const start = performance.now();
      ${tap}
      const look = () => {
        const now = performance.now() - start;
        const count = ${rows};
        if (count === 0) gone = true;
        if ((gone && count > 0) || now > 60000) requestAnimationFrame(() => resolve(gone && count > 0 ? now : null));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    })`);
    const period = (index) => `[...document.querySelectorAll("[data-periods] button")].at(${index}).click();`;
    const times = [];
    for (let run = 0; run < 3; run += 1) {
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      times.push(await timed(period(-1)));
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await timed(period(0));
    }
    assert.ok(times.every((time) => time !== null), "the card was drawn");
    t.diagnostic(`Customers and sellers, This month, 22,800 sales and payments and 800 spendings, CPU 6x slower: the spending card after ${times.map(Math.round).join(", ")} ms`);
  });
});
