import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { posText } from "../src/pos/i18n.js";
import { seedBusiest } from "./helpers/busiestShop.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { LONG, seedLists } from "./helpers/headingsShop.js";
import { ENV } from "./helpers/lookChecks.js";
import { screenMoney } from "./helpers/money.js";
import { checkStrips, stripCounts, STRIPS } from "./helpers/stripChecks.js";

// SLOW tier. rules_global.strips in real Edge at 340 and 1280: every list the module draws, with ordinary names, a name of
// 40 characters and an amount of ₵99,999.00: white strips on the tinted card, 15px and 13px text, no split word, columns
// that end at one place; with a line around the strips at S=0. SHOTS=<folder> keeps a picture of every page and look.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEEDS = {
  busiest: `await (${seedBusiest})();`,
  shop: `await (${seedLists})(${JSON.stringify(LONG)}, 9999900);
  const now = Date.now();
  for (const [category, amountPesewas] of [["rent", 9999900], ["transport", 1500], ["utilities", 700]]) await recordExpense({ amountPesewas, paidAmountPesewas: amountPesewas, category, paidWith: "cash", now });
  const { currentShopDatabase } = await import("./src/db/db.js");
  await currentShopDatabase().planPayments.bulkAdd([["cash", 5000, "confirmed"], ["momo_direct", 9999900, "confirmed"], ["momo_paystack", 5000, "failed"], ["cash", 5000, "reversed"], ["momo_direct", 5000, "waiting"]]
    .map(([method, amountPesewas, status], index) => ({ id: "plan-" + index, planId: "monthly", method, amountPesewas, reference: "", status, confirmedBy: "", createdAt: now - (150 - index * 30) * 86400000 })));`,
  // Three shops: 99,999.00 in the open one, 2,500.00 in one with a long name, and nothing in the third.
  shops: `const shopId = await openFreshShop();
  const { createShop, saveShopName } = await import("./src/db/shops.js");
  const { createShopDatabase } = await import("./src/db/db.js");
  await saveShopName("Kejetia shop");
  const adum = await createShop("Adum Central Market Provisions and Cosmetics shop");
  const tema = await createShop("Tema");
  await rememberShopAccounts([shopId, adum.id, tema.id], { userId: "u-1", role: "owner" }, { replace: true });
  const sold = (amount) => ({ id: "0190aaaa-0000-7000-8000-0000000000a1", type: "sale", amountPesewas: amount, total_amount: amount, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: amount, momoReceivedPesewas: 0, items_json: "[]", createdAt: Date.now(), updatedAt: Date.now() });
  await db.transactions.put(sold(9999900));
  const other = createShopDatabase(adum.id);
  await other.open();
  await other.transactions.put(sold(250000));
  other.close();`
};

const FRAMES = "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))";
async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await app.evaluate(FRAMES);
  const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// strips points 8 and 9: what came in, what was spent and what is on the shelf (at 0 an item without a cost: an empty shelf
// has no card). In the shops -spent Money spent and Where your money should be are the amount, in the others Money in.
const AMOUNTS = {
  zero: [0, 0, 0], week: [20_017_800, 0, 20_017_800], "week-spent": [40_035_600, 20_017_800, 20_017_800],
  long: [370_381_300, 0, 370_381_300], "long-spent": [740_762_600, 370_381_300, 370_381_300], "ones-spent": [246_913_400, 123_456_700, 123_456_700]
};
for (const [name, [taken, spent, shelf]] of Object.entries(AMOUNTS)) {
  SEEDS[name] = `const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  if (${taken}) await recordCashSale({ amountPesewas: ${taken}, attemptId: "title", now, saleItems: [] });
  if (${spent}) await recordExpense({ amountPesewas: ${spent}, paidAmountPesewas: ${spent}, category: "rent", paidWith: "cash", now });
  const item = await createProduct({ name: "Generator", pricePesewas: 100, stock: { trackStock: true, unit: "piece", countedQuantityMilli: ${shelf ? null : 1000} } });
  const { recordStockArrived } = await import("./src/db/stock.js");
  if (${shelf}) await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 1000, unitCostPesewas: ${shelf} }], now });`;
}

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  el?.click();
  return !!el;
})()`), selector);
const details = (group) => async (app) => {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, `[data-details-group="${group}"]`);
};
// Opens that sale on Today’s transactions; until its row is there, the next rows are asked for.
const SALE_ROW = `(() => {
  const row = [...document.querySelectorAll("main [role=listitem] button, main button[role=listitem]")].find((el) => el.offsetParent && el.textContent.includes("100,014.00"));
  (row ?? document.querySelector("main [data-show-more]"))?.click();
  return !!row;
})()`;
// On wide the transactions are a table that opens nothing: the sale is opened on the phone, then the window is widened.
async function openSale(app, width) {
  if (width > 340) await app.open("shop", 340, 1600);
  await app.menuRow("Today");
  await waitFor(() => app.evaluate(SALE_ROW), "the sale of the four items");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-card]")`), "Sale recorded");
  if (width > 340) {
    await app.send("Emulation.setDeviceMetricsOverride", { width, height: 1600, deviceScaleFactor: 2, mobile: false });
    // The wide layout draws the screen anew, which reads the sale again: the phone's card, still there for a moment, is not it.
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-wide-content] [data-sale-card]")`), "Sale recorded on wide");
  }
}
const EACH_LOAD = `const { applyPalette } = await import("./src/theme/applyPalette.js");
const { applyRowStripe } = await import("./src/theme/rowStripe.js");
window.__look = (palette, percent) => { applyPalette(palette); applyRowStripe(String(percent)); return true; };`;

const LOOKS = [["default", 7], ["earth", 7], ["earth", 0], ["earth", 15], ["charcoal", 15]];

// [name, seed, how it is opened, the cards that have to be there with their strips, and more at 1280 only]
const PAGES = [
  ["my-money", "shop", (app) => app.tab("Money"), { "Money in": 2, "Money spent": 2, "Where your money should be": 2, "Where the money went": 3, "Sales by seller": 3 }, { "Sold each day": 1 }],
  ["my-money-week", "shop", async (app) => { await app.tab("Money"); await app.click("^This week$"); await press(app, "[data-card=sold-each-day] [data-list-toggle]"); }, { "Sold each day": 5 }],
  ["all-shops", "shops", async (app) => { await app.tab("Money"); await press(app, "[data-shop-dropdown]"); await app.click("^All shops$"); }, { "Sales by shop": 3 }],
  ["stock", "shop", details("HowMyStockFared"), { "Money on your shelf": 5, "Running out soon": 2 }, { stockTable: 4 }],
  ["what-sells", "shop", details("WhatSells"), { "How sales were paid": 2, "Best sellers": 5, "Not sold in 30 days": 2 }],
  ["customers", "shop", details("CustomersAndSellers"), { "Customers who paid you most": 2, "Who owes you, by how long": 5, "Sales by seller": 3 }],
  ["counted-items", "shop", async (app) => { await app.tab("Money"); await press(app, "[data-profit-counts]"); }, { [posText("money.profitDetailsCounted")]: 2 }],
  // Today’s sale of the four items.
  ["sale-recorded", "shop", openSale, { saleCard: 4 }],
  // The two deliveries of the long name: six lines in the one that sold, five in the other.
  ["deliveries", "shop", async (app) => { await app.tab("Items"); await app.click(`^${LONG}`); await press(app, "[data-deliveries-row]"); }, { delivery: 11 }],
  // On wide the payments are tiles in Settings.
  ["plan-payments", "shop", async (app) => { await app.openMenu("^Open menu$|^Menu$"); await app.click("^Settings$"); await app.click("^My plan"); }, { planPayments: 5 }, null],
  // Both charts as lists.
  ["busiest", "busiest", async (app) => { await details("WhatSells")(app); for (const part of ["days", "hours"]) await press(app, `[data-busiest-chart=${part}] [data-list-toggle]`); }, { "Busiest days and hours": 10 }]
];

const TITLE_ROWS = ["Money in", "Money spent", "Where your money should be"];

test("the one figure of a card is on the row of its title at 340, 360 and 1280, or under a title that needs three lines beside it: 0.00, 200,178.00, 3,703,813.00, 1,234,567.00 and hidden", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 1600], [360, 1600], [1280, 1200]]) {
      for (const [seed, [taken, spent, onShelf]] of Object.entries(AMOUNTS)) {
        await app.open(seed, width, height);
        await app.tab("Money");
        const at = `${width}px, ${seed}`;
        const rows = (page) => TITLE_ROWS.map((title) => page?.cards.find(({ name }) => name === title)?.titleRow);
        const wanted = [taken, spent, taken - spent].map(screenMoney);
        // What is drawn once it is so: a title is measured again just before the next frame.
        const drawn = async (ready, what) => {
          await waitFor(async () => ready(await app.evaluate(STRIPS)), what);
          await app.evaluate(FRAMES);
          return app.evaluate(STRIPS);
        };
        const page = await drawn((now) => rows(now)[0]?.figure === wanted[0], `${at}: its cards`);
        assert.deepEqual(rows(page).map((row) => row?.figure), wanted, `${at}: the figure of every card is on its title row`);
        await shot(app, `title-row-my-money-${width}-${seed}`);
        checkStrips(at, page);
        if (seed === "zero" && width === 1280) assert.ok(rows(page).every(({ titleLines }) => titleLines === 1), `${at}: every title is on one line`);
        if (seed === "long") {
          if (width < 1280) assert.ok(rows(page)[2].needs > 2, `${at}: the longest title needs a third line beside its figure`);
          await app.click("Hide amounts|Show amounts");
          const hidden = await drawn((now) => rows(now)[0] && !/\d/.test(rows(now)[0].figure), `${at}: hidden`);
          checkStrips(`${at}, hidden`, hidden);
          assert.ok(rows(hidden).every((row) => row && !/\d/.test(row.figure)), `${at}: the hidden form is in the same place`);
          await app.click("Hide amounts|Show amounts");
        }
        await details("HowMyStockFared")(app);
        const shelf = (now) => now?.cards.find(({ name }) => name === "Money on your shelf")?.titleRow;
        const stock = await drawn((now) => shelf(now)?.figure === screenMoney(onShelf), `${at}: Money on your shelf`);
        await shot(app, `title-row-stock-${width}-${seed}`);
        checkStrips(`${at}, Stock`, stock);
      }
    }
  });
});

test("every strip list at 340 and 1280, in Green, Earth, without a tint and at the strongest",{ skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    // PAGES=stock,sellers: only these, while working on them.
    for (const [name, seed, open, cards, wideCards = {}] of PAGES.filter(([page]) => !process.env.PAGES || process.env.PAGES.split(",").includes(page))) {
      for (const [width, height] of [[340, 2600], [1280, 1600]]) {
        if (width === 1280 && wideCards === null) continue; // On the phone only.
        const wanted = { ...cards, ...(width === 1280 ? wideCards : {}) };
        await app.open(seed, width, height);
        await open(app, width);
        const has = (page) => page && Object.entries(wanted).every(([title, count]) => stripCounts(page)[title] === count);
        await waitFor(async () => has(await app.evaluate(STRIPS)), `${name}, ${width}px: ${JSON.stringify(wanted)}`);
        for (const [palette, percent] of LOOKS) {
          await app.evaluate(`__look(${JSON.stringify(palette)}, ${percent})`);
          const page = await app.evaluate(STRIPS);
          await shot(app, `${name}-${width}-${palette}-${percent}`);
          assert.ok(has(page), `${name}, ${width}px: its strips`);
          checkStrips(`${name}, ${width}px, ${palette} at ${percent}`, page, { palette, percent });
        }
      }
    }
  });
});
