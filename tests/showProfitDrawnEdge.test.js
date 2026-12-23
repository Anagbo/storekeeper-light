import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Show estimated profit in real Edge at 340px: every state ever drawn, not only the last. Switched off, no state of
// any screen may hold a profit word, a profit amount or a switch that is on; switched on (or never saved), the switch
// is never drawn off and the screens that show profit do. PROFIT_STATES=1 prints every state drawn, with the time
// after the tap and the frames it was painted for.

// Sugar at 19.00, delivered at 6.23, 3 sold: profit 38.31 (12.77 each).
async function seedShop(setting) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  await setPreference("hideAmounts", false);
  const midnight = new Date().setHours(0, 0, 0, 0);
  const item = await createProduct({ name: "Sugar", pricePesewas: 1900, stock: { trackStock: true, unit: "bag", countedQuantityMilli: null } });
  await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10_000, unitCostPesewas: 623 }], now: midnight + 1000 });
  await recordCashSale({
    amountPesewas: 5700, attemptId: "edge-profit", now: midnight + 2000,
    saleItems: [{ productId: item.id, name: "Sugar", unit: "bag", quantityMilli: 3000, unitPricePesewas: 1900, total_amount: 5700 }]
  });
  if (setting !== null) await setPreference("showEstimatedProfit", setting);
}
const SEEDS = {
  off: `await (${seedShop})(false);`,
  on: `await (${seedShop})(true);`,
  never: `await (${seedShop})(null);`
};

// The words that name the setting itself, and the cost field's helper, are not a profit figure.
const WATCH = `
  window.__drawn = [];
  let tapped = performance.now();
  document.addEventListener("click", () => { tapped = performance.now(); }, true);
  const state = () => {
    const root = document.getElementById("root");
    if (!root) return null;
    const text = root.textContent;
    const input = document.getElementById("settings-profit");
    return {
      title: document.querySelector("main h1")?.textContent.trim() ?? "",
      toggle: input ? (input.checked ? "on" : "off") : "none",
      words: text.replace(/Show estimated profit|work out your profit/g, "").match(/.{0,24}[Pp]rofit.{0,24}/g) ?? [],
      amounts: ["38.31", "12.77"].filter((amount) => text.includes(amount))
    };
  };
  let last = "";
  new MutationObserver(() => {
    const now = state();
    if (!now || JSON.stringify(now) === last) return;
    last = JSON.stringify(now);
    window.__drawn.push({ ...now, at: Math.round(performance.now() - tapped), frames: 0 });
  }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  const frame = () => { const entry = window.__drawn.at(-1); if (entry) entry.frames += 1; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
`;

// Each screen: the taps from the start, its title once it is there, and what it shows of profit when the setting is on.
const SCREENS = [
  { name: "Settings", steps: ["menu:open", "^Settings"], title: "Settings", ready: `!!document.getElementById("settings-profit")`, toggle: true },
  { name: "My money", steps: ["tab:Money"], title: "My money", ready: `!!document.querySelector("[data-my-money-section]")`, profit: true },
  { name: "What sells", steps: ["tab:Money", "^More details", "^What sells"], title: "What sells", ready: `/Sugar/.test(document.querySelector("main").textContent)` },
  { name: "How my stock fared", steps: ["tab:Money", "^More details", "^Stock"], title: "Stock", ready: `!!document.querySelector("[data-stock-row]")`, profit: true },
  { name: "Items list", steps: ["tab:Items"], title: "My items",ready: `/Sugar/.test(document.querySelector("main").textContent)` },
  { name: "Edit item", steps: ["tab:Items", "^Sugar"], title: null, ready: `!!document.querySelector("[data-cost-field]")` },
  { name: "Deliveries", steps: ["tab:Items", "^Sugar", "^Deliveries"], title: "Deliveries", ready: `!!document.querySelector("[data-delivery]")`, profit: true },
  { name: "New item", steps: ["tab:Items", "^New item$"], title: "New item", ready: `!!document.querySelector("[data-cost-field]")` },
  { name: "Stock arrived", steps: ["tab:Items", "^Stock arrived$"], title: "Stock arrived", ready: `!!document.querySelector("main input")` }
];

async function drawn(app, screen, at) {
  await app.steps(screen.steps);
  const title = screen.title === null ? "true" : `document.querySelector("main h1")?.textContent.trim() === ${JSON.stringify(screen.title)}`;
  await waitFor(() => app.evaluate(`${title} && ${screen.ready}`), `${at}: the screen`);
  // Time for a late read to draw something more.
  await sleep(700);
  return app.evaluate("window.__drawn.splice(0)");
}

const line = (entry) => `${entry.at} ms, ${entry.frames} frames, “${entry.title}”, switch ${entry.toggle}, words ${JSON.stringify(entry.words)}, amounts ${JSON.stringify(entry.amounts)}`;

test("Show estimated profit in Edge at 340px: every state drawn keeps the saved answer", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  const faults = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: WATCH }, async (app) => {
    for (const seed of Object.keys(SEEDS)) {
      const off = seed === "off";
      // Never saved is today's default, on: one opening of each screen that reads it is enough.
      for (const screen of seed === "never" ? SCREENS.filter(({ toggle, profit }) => toggle || profit) : SCREENS) {
        await app.open(seed, 340, 760);
        // The first opening of the page, then the same screen opened again.
        for (const opening of ["first", "again"]) {
          const at = `${seed}, ${screen.name}, ${opening}`;
          if (opening === "again") {
            await app.tab("Sell");
            await app.evaluate("window.__drawn.splice(0), true");
          }
          const states = await drawn(app, screen, at);
          if (process.env.PROFIT_STATES) console.log(`${at}\n  ${states.map(line).join("\n  ")}`);
          const wrong = states.filter((entry) => (off
            ? entry.toggle === "on" || entry.words.length > 0 || entry.amounts.length > 0
            : entry.toggle === "off"));
          if (wrong.length) faults.push(`${at}: drawn ${line(wrong[0])}`);
          const last = states.at(-1);
          if (screen.toggle && last?.toggle !== (off ? "off" : "on")) faults.push(`${at}: the switch ends ${last?.toggle}`);
          if (!off && screen.profit && !(last?.words.length && last.amounts.includes("38.31"))) faults.push(`${at}: no profit shown, ${last ? line(last) : "nothing drawn"}`);
        }
      }
    }
  });
  assert.deepEqual(faults, []);
});
