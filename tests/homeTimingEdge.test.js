import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.home_layout item 4: how long Home takes to open in a large shop (200 items, 20,000 sales, 400 people
// who owe) at a 6x CPU slowdown, phone and wide, for each Today’s transactions placement. Printed, never asserted:
// from the tap on Home to the money block, to the Owed card, and to the last change of the page (nothing changes
// for 1.5 seconds after it).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEED = `await (${seedLargeShop})({ people: true });`;

const OPEN_HOME = `new Promise((resolve) => {
  const tab = document.querySelector('[data-tab-bar] button[data-tab="Home"]') ??
    [...document.querySelectorAll("[data-side-nav] button")].find((b) => /^Home$/.test((b.getAttribute("aria-label") || b.textContent).trim()));
  const at = { money: null, owed: null, last: 0 };
  const start = performance.now();
  const since = () => performance.now() - start;
  const watch = new MutationObserver(() => { at.last = since(); });
  watch.observe(document.querySelector("#root"), { childList: true, subtree: true, characterData: true });
  const look = () => {
    const now = since();
    if (at.money === null && document.querySelector("main [data-block]")) at.money = now;
    if (at.owed === null && document.querySelector("main [data-owed-card]")) at.owed = now;
    if ((at.money !== null && at.owed !== null && now - at.last > 1500) || now > 20000) { watch.disconnect(); resolve(at); }
    else requestAnimationFrame(look);
  };
  tab.click();
  requestAnimationFrame(look);
})`;

for (const placement of ["row", "latest"]) {
  test(`Home of a large shop opens, ${placement} (timed at 6x slowdown, phone and wide, 3 runs each)`, { skip, timeout: 600_000 }, async (t) => {
    await withEdgeApp({ seeds: { large: SEED }, env: { ...ENV, VITE_HOME_TRANSACTIONS: placement } }, async (app) => {
      for (const [name, width, height] of [["phone 340px", 340, 640], ["wide 1280px", 1280, 800]]) {
        await app.open("large", width, height);
        const runs = [];
        for (let run = 0; run < 3; run += 1) {
          await app.tab("Items");
          await waitFor(() => app.evaluate(`!document.querySelector("main [data-owed-card]")`), "away from Home");
          await sleep(1500);
          await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
          runs.push(await app.evaluate(OPEN_HOME));
          await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        }
        for (const { money, owed } of runs) assert.ok(money !== null && owed !== null, `${name}: the money block and the Owed card were drawn`);
        const list = (key) => runs.map((run) => Math.round(run[key])).join(", ");
        t.diagnostic(`Home (${placement}), ${name}, 200 items, 20,000 sales, CPU 6x slower: money block after ${list("money")} ms; Owed card after ${list("owed")} ms; last change after ${list("last")} ms`);
      }
    });
  });
}
