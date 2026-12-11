import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as BASE_SEEDS } from "./helpers/lookChecks.js";

// 19 A little at a time in real Edge at 360 and 1280: the debt module cannot be loaded (the seed makes
// its loader fail, as a dropped connection does on the dev server). Save plan shows "This screen could
// not finish loading…", never "Enter a valid…"; nothing is shown before Save plan; changing the
// frequency takes the message away; nothing scrolls sideways.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SEEDS = {
  offline: `${BASE_SEEDS.base}
  saveModuleLoaders.debts = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: http://localhost/src/db/debts.js"));
  saveModuleLoaders.debtLedger = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: http://localhost/src/db/debtLedger.js"));`
};
const VISITS = [
  { width: 360, height: 760, sell: ["sell:amount"] },
  { width: 1280, height: 800, sell: ["sell:amount"] }
];
const ALERTS = `[...document.querySelectorAll("main [role=alert]")].map((el) => el.innerText.trim())`;
const SCROLL = `({ inner: innerWidth, scroll: document.documentElement.scrollWidth })`;

test("19 Save plan with the debt module failing, at 360 and 1280: the loading message, cleared by a new frequency", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const visit of VISITS) {
      const at = `${visit.width}px`;
      await app.open("offline", visit.width, visit.height);
      await app.steps([...visit.sell, "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "A little at a time"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("main input")`), `${at}: 19`);
      assert.deepEqual(await app.evaluate(ALERTS), [], `${at}: nothing is shown before Save plan`);
      await app.steps(["type:1", "^Save plan$"]);
      await waitFor(async () => (await app.evaluate(ALERTS)).length > 0, `${at}: the message`);
      const shown = await app.evaluate(ALERTS);
      assert.deepEqual(shown, ["This screen could not finish loading. Open it once with internet, then try again."], at);
      const widths = await app.evaluate(SCROLL);
      assert.ok(widths.scroll <= widths.inner, `${at}: no sideways scroll`);
      await app.steps(["^Every month$"]);
      await sleep(200);
      assert.deepEqual(await app.evaluate(ALERTS), [], `${at}: a new frequency clears it`);
    }
  });
});
