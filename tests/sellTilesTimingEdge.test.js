import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sell_tiles_four point 6: how long Sell takes to open in a large shop (200 items, 20,000 sales) at a 6x
// CPU slowdown, phone and wide. Printed, never asserted: from the tap on Sell to the first tile, to + New item, and
// to the last change of the page (nothing changes for 1.5 seconds after it).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// On top of the large shop: Item 150 is in 40 more sales, so the ranking brings it to the first place (it is not among
// the first 4 A to Z) and the moment the ranking arrives can be seen.
const SEED = `await (${seedLargeShop})();
  const { currentShopDatabase } = await import("./src/db/db.js");
  const sales = currentShopDatabase().transactions;
  const one = await sales.get("sale-19999");
  const line = { ...JSON.parse(one.items_json)[0], productId: "item-149" };
  await sales.bulkAdd(Array.from({ length: 40 }, (_, index) => ({ ...one, id: "more-" + index, items_json: JSON.stringify([line]) })));`;

const OPEN_SELL =`new Promise((resolve) => {
  const tab = document.querySelector('[data-tab-bar] button[data-tab="Sell"]') ??
    [...document.querySelectorAll("[data-side-nav] button")].find((b) => /^Sell$/.test((b.getAttribute("aria-label") || b.textContent).trim()));
  const at = { first: null, newItem: null, ranked: null, last: 0 };
  const start = performance.now();
  const since = () => performance.now() - start;
  const watch = new MutationObserver(() => { at.last = since(); });
  watch.observe(document.querySelector("#root"), { childList: true, subtree: true, characterData: true });
  const look = () => {
    const now = since();
    if (at.first === null && document.querySelector("[data-item-tile]")) at.first = now;
    if (at.newItem === null && at.first !== null && [...document.querySelectorAll("main button")].some((b) => /New item$/.test(b.textContent))) at.newItem = now;
    if (at.ranked === null && document.querySelector("[data-item-tile]")?.dataset.itemTile === "Item 150") at.ranked = now;
    if ((at.newItem !== null && at.ranked !== null && now - at.last > 1500) || now > 15000) { watch.disconnect(); resolve(at); }
    else requestAnimationFrame(look);
  };
  tab.click();
  requestAnimationFrame(look);
})`;

test("Sell of a large shop opens (timed at 6x slowdown, phone and wide, 3 runs each)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: SEED }, env: ENV }, async (app) => {
    for (const [name, width, height] of [["phone 340px", 340, 640], ["wide 1280px", 1280, 800]]) {
      await app.open("large", width, height);
      const runs = [];
      for (let run = 0; run < 3; run += 1) {
        await app.tab("Home");
        await waitFor(() => app.evaluate(`!document.querySelector("[data-item-tile]")`), "Home");
        await sleep(1500);
        await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
        runs.push(await app.evaluate(OPEN_SELL));
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
      for (const { first, newItem, ranked } of runs) assert.ok(first !== null && newItem !== null && ranked !== null, `${name}: the tiles, + New item and the ranking were drawn`);
      const list = (key) => runs.map((run) => Math.round(run[key])).join(", ");
      t.diagnostic(`Sell, ${name}, 200 items, 20,000 sales, CPU 6x slower: first tile after ${list("first")} ms; + New item after ${list("newItem")} ms; the most sold first after ${list("ranked")} ms; last change after ${list("last")} ms`);
    }
  });
});
