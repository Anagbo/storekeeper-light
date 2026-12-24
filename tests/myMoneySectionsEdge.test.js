import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 33 REGROUPED (V2-5b), real Edge at 340x667 and 360x740: the four headings Money, Sales, Profit, Owed each
// on one line and not cut, in order, no sideways scroll, the moved cards under the right heading, in the three
// periods, with Hide amounts on, and with the profit card hidden (its heading goes too).
// SECTIONS_SHOTS_DIR=<folder> saves screenshots: the top, each section scrolled into view.
const BASE = `await setPreference("posSetupCompleted", true);
    await setPreference("hideAmounts", false);
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 2700, now: Date.now() - 86400000 });
    await recordCashSale({ amountPesewas: 123456, saleItems: [], now: Date.now() - 60000 });
    await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 5000, category: "transport", paidWith: "cash" });
    await recordExpense({ amountPesewas: 28000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash", payBy: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });`;
const SEEDS = {
  shop: BASE,
  hiddenAmounts: `${BASE}
    await setPreference("hideAmounts", true);`,
  noProfit: `${BASE}
    await setPreference("showEstimatedProfit", false);`
};
const skip = !browser && "no browser";
const SHOTS = process.env.SECTIONS_SHOTS_DIR;

const STATE = `(() => {
  const sections = [...document.querySelectorAll("[data-my-money-section]")];
  const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size; };
  return {
    overflow: document.scrollingElement.scrollWidth > window.innerWidth,
    sections: sections.map((section) => {
      const h = section.querySelector("h2");
      const box = h.getBoundingClientRect();
      return {
        name: section.dataset.myMoneySection,
        top: section.getBoundingClientRect().top,
        headingLines: lines(h),
        cut: h.scrollWidth > h.clientWidth + 0.5 || box.right > window.innerWidth,
        isButton: !!h.closest("button, a, [role=button]"),
        cards: [...section.querySelectorAll("[data-block],[data-card],[data-tiles]")].map((el) => el.dataset.card ?? el.dataset.block ?? "tiles")
      };
    }),
    cardsOutside: [...document.querySelectorAll("main [data-block],main [data-card],main [data-tiles]")].filter((el) => !el.closest("[data-my-money-section]")).length
  };
})()`;

async function shots(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const take = async (suffix) => {
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${SHOTS}/${name}-${suffix}.png`, Buffer.from(data, "base64"));
  };
  await app.evaluate(`(() => { for (const el of [document.scrollingElement, ...document.querySelectorAll("*")]) el.scrollTop = 0; return true; })()`);
  await sleep(150);
  await take("top");
  for (const heading of await app.evaluate(`[...document.querySelectorAll("[data-my-money-section]")].map((s) => s.dataset.myMoneySection)`)) {
    await app.evaluate(`(() => { document.querySelector('[data-my-money-section="${heading}"]').scrollIntoView({ block: "start" }); return true; })()`);
    await sleep(150);
    await take(heading);
  }
}

async function openMoney(app, seed, width, height) {
  await app.open(seed, width, height);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`!!document.querySelector('[data-tab="MyMoney"][aria-current="page"]') && !!document.querySelector("[data-my-money-section]")`), "33 with its sections");
  await sleep(200);
}

// oneDay: Today has no Sold each day (sweep_30b point 52, 24 Dec 2026).
function check(state, where, { profit = true, oneDay = true } = {}) {
  assert.equal(state.overflow, false, `${where}: no sideways scroll`);
  const want = profit ? ["Money", "Sales", "Profit", "Owed"] : ["Money", "Sales", "Owed"];
  assert.deepEqual(state.sections.map((s) => s.name), want, `${where}: the headings in order`);
  const tops = state.sections.map((s) => s.top);
  assert.deepEqual([...tops].sort((a, b) => a - b), tops, `${where}: drawn top to bottom in that order`);
  for (const s of state.sections) {
    assert.equal(s.headingLines, 1, `${where}: ${s.name} on one line`);
    assert.equal(s.cut, false, `${where}: ${s.name} not cut`);
    assert.equal(s.isButton, false, `${where}: ${s.name} is not a button or link`);
  }
  const by = Object.fromEntries(state.sections.map((s) => [s.name, s.cards]));
  assert.deepEqual(by.Money, ["money-left", "money-spent", "where-money-went", "should-have-left"], `${where}: Money cards`);
  assert.deepEqual(by.Sales.filter((name) => name !== "sales-by-seller"), oneDay ? ["money-in"] : ["money-in", "sold-each-day"], `${where}: Sales cards`);
  if (profit) assert.deepEqual(by.Profit, ["profit"], `${where}: Profit card`);
  assert.deepEqual(by.Owed, ["tiles"], `${where}: Owed tiles`);
  assert.equal(state.cardsOutside, 0, `${where}: nothing outside the four sections`);
}

test("V2-5b: My money (33) headings at 340x667 and 360x740, three periods, Hide amounts on, profit hidden", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      await openMoney(app, "shop", width, height);
      for (const period of ["Today", "This week", "This month"]) {
        await app.click(`^${period}$`);
        // Amounts stay hidden for a moment while the period's figures load; wait for the real ones.
        await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-hidden-amount]").length === 0 && /1,234/.test(document.querySelector("main").textContent)`), `${period} figures`)
          .catch(async (error) => { throw new Error(`${error.message}: ${await app.evaluate(`document.querySelectorAll("main [data-hidden-amount]").length + " hidden; " + document.querySelector("main").textContent.slice(0, 300)`)}`); });
        await sleep(200);
        check(await app.evaluate(STATE), `${width} ${period}`, { oneDay: period === "Today" });
        await shots(app, `${width}-${period.replace(/\s/g, "-")}`);
      }
      await openMoney(app, "hiddenAmounts", width, height);
      check(await app.evaluate(STATE), `${width} Hide amounts on`);
      assert.ok(await app.evaluate(`document.querySelector("main").textContent.includes("••••")`), `${width}: amounts are hidden`);
      await shots(app, `${width}-hidden`);
      await openMoney(app, "noProfit", width, height);
      check(await app.evaluate(STATE), `${width} profit hidden`, { profit: false });
      await shots(app, `${width}-no-profit`);
    }
  });
});
