import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, checkBar, readSell, sellSeed } from "./helpers/sellBar.js";

// layout_v2 point 7 (V2-2), real Edge: WITHOUT the keyboard the grid of 20 shows at least four FULL tile rows at
// 340x667 and five at 360x740 (header 56, the sync strip when shown, tab bar 56, bar 72), with the sale empty and
// with items in it. The strip is made to show by taking the page offline (the offline strip, 28px).
const SEEDS = { shop: sellSeed(30) };
const skip = !browser && "no browser";
const NEED = { 340: 4, 360: 5 };

test("20: four full tile rows at 340x667 and five at 360x740, with and without the sync strip, empty and with items", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      for (const offline of [false, true]) {
        const at = `${width}x${height}${offline ? " with the strip" : ""}`;
        await app.open("shop", width, height);
        await app.send("Network.enable");
        await app.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await app.toSell();
        await app.allItems();
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 30`), `${at}: 30 tiles`);
        if (offline) await waitFor(() => app.evaluate(`!!document.querySelector("[data-sync-strip]")`), `${at}: the strip`);
        for (const items of [0, 2]) {
          if (items) { await addItem(app, "Item 01"); await addItem(app, "Item 02"); await app.allItems(); }
          await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
          const s = await readSell(app);
          const what = `${at}, ${items} in the sale`;
          checkBar(s, what);
          assert.ok(s.header.height <= 56.5, `${what}: header 56px or less`);
          assert.ok(Math.abs(s.tabs.height - 56) < 0.5, `${what}: tab bar 56px`);
          if (offline) assert.ok(s.strip && s.strip.height <= 28.5, `${what}: the strip is 28px or less`);
          else assert.equal(s.strip, null, `${what}: no strip`);
          console.log(`${what}: ${s.fullRows} full tile rows`);
          assert.ok(s.fullRows >= NEED[width], `${what}: at least ${NEED[width]} full tile rows (${s.fullRows})`);
        }
        await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await sleep(100);
      }
    }
  });
});
