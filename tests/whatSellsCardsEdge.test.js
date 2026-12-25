import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// The two money cards of What sells (rules_global.analysis_5_6) in real Edge, 340px and wide, with the longest
// amounts and the longest dates; then one timing in the large shop (printed, never asserted).
// SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: 9,999,999.00 cash, and 5,000,000.00 on credit with 1,000,000.00 paid by MoMo. Yesterday, at its first
// moment (so before now on the clock): 4,000,000.00 cash.
async function seedSales() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const yesterday = new Date(new Date().setHours(0, 0, 0, 0));
  yesterday.setDate(yesterday.getDate() - 1);
  await recordCashSale({ amountPesewas: 999_999_900, attemptId: "edge-1" });
  await recordCreditSale({ name: "Ama", amountPesewas: 500_000_000, initialPaymentPesewas: 100_000_000, paymentMethod: "momo", attemptId: "edge-2" });
  await recordCashSale({ amountPesewas: 400_000_000, attemptId: "edge-3", now: yesterday.getTime() });
}

const PAGE = (lines) => `(() => {
  const cards = [...document.querySelectorAll("main [data-money-card]")];
  if (cards.length !== 2 || document.querySelectorAll("main [data-money-line]").length !== ${lines} || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const leaves = cards.flatMap((card) => [...card.querySelectorAll("*")]).filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    cards: cards.map((card) => ({ ...box(card), name: card.dataset.moneyCard, padding: getComputedStyle(card).padding })),
    lists: [...document.querySelectorAll("main [data-what-sells-list]")].map((list) => box(list).top),
    periods: box(document.querySelector("[data-period-choice]")).bottom,
    lines: [...document.querySelectorAll("main [data-money-line]")].map((line) => {
      // How sales were paid is in strips (rules_global.strips), Against the period before is not.
      const amount = line.querySelector("strong, [data-row-fact]");
      const bar = line.querySelector("[data-bar]");
      const fill = bar.children.length > 1 ? bar.firstElementChild : null;
      return { least: line.dataset.strip ? 43.5 : 48, name: text(line.querySelector("[data-row-name], span > span")), amount: text(amount), height: box(line).height, amountLines: new Set([...amount.getClientRects()].map((r) => Math.round(r.top))).size,
        bar: box(bar).width, barHeight: box(bar).height, fill: fill ? box(fill).width : 0, colour: fill && getComputedStyle(fill).backgroundColor };
    }),
    total: text(document.querySelector("[data-money-total]")),
    outside: cards.flatMap((card) => { const own = box(card); return [...card.querySelectorAll("*")].filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; }).map(text); }),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    buttons: [...document.querySelectorAll("main button")].filter((b) => b.offsetParent && !b.closest("[data-periods]")).map((b) => ({ name: b.getAttribute("aria-label") || text(b), height: box(b).height }))
  };
})()`;
const GREEN = "rgb(3, 84, 63)";
const GREY = "rgb(100, 116, 139)";

// Other dates, then the 366 days up to today.
const pad = (number) => String(number).padStart(2, "0");
const key = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const daysBack = (days) => {
  const now = new Date();
  return key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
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

test("both cards in Edge at 340, 800 and 1280: they fit with the longest amounts and dates", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { sales: `await (${seedSales})();` }, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      await app.open("sales", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^What sells$");
      const check = async (state, amounts) => {
        const at = `${width}px, ${state}`;
        const page = await waitFor(() => app.evaluate(PAGE(7)).then((next) => next && next.lines[1].amount === amounts[1] && next.lines[0].name.includes("–") === (state === "366 days") && next), at);
        await shot(`cards-${width}-${state.replace(" ", "-")}`);
        assert.deepEqual(page.lines.map(({ amount }) => amount), amounts, at);
        assert.deepEqual(page.lines.slice(4).map(({ name }) => name), ["Cash", "MoMo", "Owe"], at);
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
        assert.deepEqual(page.outside, [], `${at}: nothing outside its card or cut`);
        assert.deepEqual(page.small, [], `${at}: no text under 17px`);
        for (const { name, height: tall } of page.buttons) assert.ok(tall >= 48, `${at}: ${name} is 48px or taller (${tall})`);
        for (const line of page.lines) {
          assert.ok(line.height >= line.least, `${at}: ${line.name} is ${line.least}px or taller (${line.height})`);
          assert.equal(line.amountLines, 1, `${at}: ${line.amount} on one line`);
          assert.equal(line.barHeight, 8, at);
        }
        // Period picker, the two cards, Best sellers, Not sold in 30 days.
        const [before, paid] = page.cards;
        assert.deepEqual([before.name, paid.name], ["before", "paid"], at);
        // rules_global.wide_v2 F (23 Dec 2026): from 1024px the two lists are beside each other too.
        assert.ok(page.periods <= before.top && Math.max(before.bottom, paid.bottom) <= page.lists[0] && (width === 1280 ? page.lists[0] === page.lists[1] : page.lists[0] < page.lists[1]), `${at}: the order`);
        if (width === 1280) {
          assert.ok(Math.abs(before.top - paid.top) < 1 && Math.abs(before.height - paid.height) < 1 && before.right < paid.left, `${at}: side by side, equal height`);
        } else assert.ok(before.bottom <= paid.top, `${at}: one under the other`);
        return page;
      };
      const today = await check("Today", ["₵14,999,999.00", "₵4,000,000.00", "₵10,999,999.00", "₵4,000,000.00", "₵9,999,999.00", "₵1,000,000.00", "₵4,000,000.00"]);
      assert.equal(today.total, "Total₵14,999,999.00");
      // Each pair against its larger, the mix against Cash.
      const shares = [1, 4_000_000 / 14_999_999, 1, 4_000_000 / 10_999_999, 1, 1_000_000 / 9_999_999, 4_000_000 / 9_999_999];
      today.lines.forEach((line, index) => {
        assert.ok(Math.abs(line.fill - line.bar * shares[index]) <= 1, `${width}: the bar of line ${index} (${line.fill} of ${line.bar})`);
        assert.equal(line.colour, index === 1 || index === 3 ? GREY : GREEN, `${width}: line ${index}`);
      });

      await fillLongRange(app);
      await app.click("^Show these dates$");
      const long = await check("366 days", ["₵18,999,999.00", "₵0.00", "₵14,999,999.00", "₵0.00", "₵13,999,999.00", "₵1,000,000.00", "₵4,000,000.00"]);
      assert.deepEqual([long.lines[1].fill, long.lines[3].fill], [0, 0], `${width}: nothing drawn for zero`);
    }
  });
});

test("the cards of a large shop: This month, then 366 days (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})();` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.click("^What sells$");
    // rules_global.list_limit: Not sold in 30 days shows 5 rows at first (it was 10).
    const settled = `document.querySelectorAll("[data-money-line]").length === 6 && document.querySelectorAll('[data-what-sells-list="slow"] [data-what-sells-row]').length === 5`;
    await waitFor(() => app.evaluate(settled), "the screen of Today", 60_000);
    // From the tap to each part painted with the new period: its old content goes first (the loading line).
    const timed = (tap) => app.evaluate(`new Promise((resolve) => {
      const count = {
        before: () => document.querySelectorAll('[data-money-card="before"] [data-money-line]').length,
        paid: () => document.querySelectorAll('[data-money-card="paid"] [data-money-line]').length,
        best: () => document.querySelectorAll('[data-what-sells-list="best"] [data-what-sells-row]').length
      };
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
      await timed(period(0));
    }
    await throttle(1);
    const list = (times, name) => times.map((time) => Math.round(time[name])).join(", ");
    for (const [name, times] of [["This month", months], ["366 days", years]]) {
      for (const time of times) assert.deepEqual(Object.keys(time).sort(), ["before", "best", "paid"], `${name}: everything was drawn`);
      t.diagnostic(`${name}, 20,000 sales, CPU 6x slower: Against the period before after ${list(times, "before")} ms; How sales were paid after ${list(times, "paid")} ms; Best sellers after ${list(times, "best")} ms`);
    }
  });
});
