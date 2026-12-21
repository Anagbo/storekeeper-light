import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { PINNED_ROWS, checkPinnedAboveTabs } from "./helpers/pinnedRows.js";

// V2-2 H (decided 18 Dec 2026): the tab bar covered My items' pinned Stock arrived / Count stock bar (a tap in the
// middle of Stock arrived landed on the Items tab). Every screen that shows the tab bar and has a pinned bottom row
// of its own puts that row directly ABOVE the tab bar in the page column; nothing overlaps; a tap in the centre of
// each pinned button hits it. Real Edge at 340x667 and 360x740, every screen that shows the tab bar.
// V2-3b: "directly above" is now above the Sell circle's 8px float clearance (checkPinnedAboveTabs).
const SEEDS = {
  shop: `await setPreference("posSetupCompleted", true);
    await recordCreditSale({ name: "Amoto", amountPesewas: 2700, now: Date.now() - 86400000 });
    for (let n = 1; n <= 30; n += 1) {
      await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 20000 } });
    }
    await recordCashSale({ amountPesewas: 500, saleItems: [], now: Date.now() - 60000 });`
};
const skip = !browser && "no browser";
const settle = (app, what, check) => waitFor(() => app.evaluate(`!document.querySelector('main [role="status"]') && (${check})`), what);

// Each screen with the tab bar, how to reach it, and how many pinned rows of its own it has (0: none, checked anyway).
const SCREENS = [
  { name: "20 Sell with items", rows: 1, go: async (app) => { await app.tab("Sell"); await settle(app, "20", `document.querySelectorAll("[data-item-tile]").length > 0`); } },
  { name: "15 Sell (keypad)", rows: 1, go: async (app) => { await app.sellByAmount(); } },
  // rules_global.list_limit: 5 of the 30 items at first, then Show more.
  { name: "39 My items", rows: 1, go: async (app) => { await app.tab("Items"); await settle(app, "39", `document.querySelectorAll("[data-stock-chip]").length === 5`); } },
  { name: "32 Owed", rows: 0, go: async (app) => { await app.tab("Owed"); await settle(app, "32", `/Amoto/.test(document.querySelector("main").textContent)`); } },
  // V2-3b (layout_v2 points 5 and 10): Home's content is the Home slot; the Money slot is My money 33.
  { name: "22 Home", rows: 0, go: async (app) => { await app.tab("Home"); await settle(app, "Home", `!!document.querySelector('[data-tab="Home"][aria-current="page"]') && document.querySelectorAll("main button").length > 2`); } },
  { name: "33 Money (My money)", rows: 0, go: async (app) => { await app.tab("Money"); await settle(app, "Money", `!!document.querySelector('[data-tab="MyMoney"][aria-current="page"]') && document.querySelectorAll("main button").length > 2`); } },
  { name: "24 Today’s transactions", rows: 0, go: async (app) => { await app.menuRow("Today’s transactions"); await settle(app, "24", `/Today/.test(document.querySelector("main h1")?.textContent ?? "")`); } }
];

test("V2-2 H: on every screen with the tab bar a pinned row sits directly above it and its buttons take their own taps (340x667, 360x740)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      for (const screen of SCREENS) {
        await app.open("shop", width, height);
        await screen.go(app);
        await sleep(200);
        checkPinnedAboveTabs(await app.evaluate(PINNED_ROWS), `${screen.name} ${width}x${height}`, { wantRows: screen.rows });
      }
    }
  });
});
