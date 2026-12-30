import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor } from "./helpers/edgeApp.js";
import { homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// The owner who may only look, a shop of 200 items and many sales on a phone 6x slower: how long the first load takes,
// from the first page asked to the first figures on Home, and how long Home takes to show them afterwards. Printed, never
// asserted (as homeTimingEdge.test.js). The server runs in the same slowed page, so its own work is printed beside it.
// The whole of it takes 6 minutes, and every page of 500 records about as long as the one before: so 2,000 sales, unless
// VIEWER_SALES=20000 is set.
const SALES = Number(process.env.VIEWER_SALES) || 2_000;

const pulls = `window.__server.asked.filter(({ call }) => /pull/.test(call))`;

// Starts something and waits until Home shows its first figure: the page keeps the time, looked at once a second.
async function firstFigures(app, start, limitMs = 60_000) {
  await app.evaluate(`(() => {
    window.__shown = null;
    const from = performance.now();
    const own = window.__server.ownMs();
    const look = () => {
      const card = document.querySelector("main [data-viewer-figure]");
      if (card?.textContent.includes("₵")) window.__shown = { from, ms: Math.round(performance.now() - from), serverMs: Math.round(window.__server.ownMs() - own), sales: card.textContent };
      else setTimeout(look, 25);
    };
    ${start}
    setTimeout(look);
    return true;
  })()`);
  await waitFor(() => app.evaluate(`!!window.__shown`), "the first figures on Home", limitMs);
  return app.evaluate(`window.__shown`);
}

test("first load of a large shop, and its Home (timed at 6x slowdown)", { skip: !browser, timeout: 900_000 }, async (t) => {
  await withViewerApp({ large: { whole: false, shops: 1, items: 200, big: false, many: SALES, hold: true } }, async (app) => {
    const throttle = (rate) => app.send("Emulation.setCPUThrottlingRate", { rate });
    await app.open("large", 412, 915);
    await waitFor(() => app.evaluate(`${pulls}.length > 0`), "the first page asked", 60_000);
    await throttle(6);
    let first;
    try {
      first = await firstFigures(app, `window.__server.set({ hold: false });`, 480_000);
    } finally {
      await throttle(1);
      const at = await app.evaluate(`${pulls}.map(({ at }) => at)`);
      t.diagnostic(`${at.length} pages; ms from one to the next: ${at.slice(1).map((time, index) => time - at[index]).join(", ")}`);
    }
    t.diagnostic(`First load, 200 items, ${SALES} sales, CPU 6x slower: first figures on Home after ${first.ms} ms (${first.serverMs} ms of it the test's own server)`);
    await homeStands(app);

    const runs = [];
    for (let run = 0; run < 3; run += 1) {
      await app.tab("Items");
      await waitFor(() => app.evaluate(`!document.querySelector("main [data-viewer-figure]")`), "away from Home");
      await sleep(1_000);
      await throttle(6);
      runs.push(await firstFigures(app, `document.querySelector('[data-tab-bar] button[data-tab="Home"]').click();`));
      await throttle(1);
      await homeStands(app);
    }
    t.diagnostic(`Home of that shop, opened again, CPU 6x slower: first figures after ${runs.map(({ ms }) => ms).join(", ")} ms`);
    for (const { sales } of runs) assert.equal(sales, first.sales, "the same figures");
  });
});
