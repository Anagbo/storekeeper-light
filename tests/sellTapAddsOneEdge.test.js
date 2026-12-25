import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 20 TAP ADDS ONE in real Edge at 340 and 1280: two tiles tapped are two lines, the sale can go on, nothing
// overflows; a tap above what is left shows its notice, above the bar on the phone. SHOTS=<folder> keeps the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SHOTS;
const SEEDS = {
  shop: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Motorbike tyre 130/70-12", pricePesewas: 45000, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 1000 } });
  for (let n = 1; n <= 12; n += 1) await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 300 });`
};
const box = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`;
// How many item tiles the over-stock notice's box overlaps (none when there is no notice).
const TILES_UNDER_NOTICE = `(() => { const n = document.querySelector("[data-over-stock-notice]")?.getBoundingClientRect(); if (!n) return 0;
  return [...document.querySelectorAll("[data-item-tile]")].filter((tile) => { const r = tile.getBoundingClientRect(); return r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top; }).length; })()`;

test("a tap on a tile adds one at 340 and 1280: two tiles, two lines, nothing overflows", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const badge = (name) => app.evaluate(`document.querySelector('[data-item-tile="${name}"] [data-count-badge]')?.textContent ?? ""`);
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      const phone = width === 340;
      const fits = async (what) => assert.ok(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width}: ${what}: nothing overflows`);
      const tyre = "Motorbike tyre 130/70-12";
      await app.open("shop", width, height);
      await app.toSell();
      await app.click("^Bread, ");
      await app.click("^Motorbike tyre 130/70-12, ");
      await waitFor(async () => (await badge("Bread")) === "×1" && (await badge(tyre)) === "×1", `${width}: both tiles are ×1`);
      await sleep(300);
      assert.equal(await app.evaluate(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.getAttribute("aria-label") === "Delete last digit")`), false, `${width}: no keypad`);
      const button = phone ? /^Next · / : /Done$/;
      assert.equal(await app.evaluate(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && ${button}.test(b.textContent.trim()))?.disabled`), false, `${width}: the sale can go on`);
      await fits("two items");
      await shot(`two-${width}`);

      // One more tyre than there is.
      await app.click("^Motorbike tyre 130/70-12, ");
      await waitFor(async () => (await badge(tyre)) === "×2", `${width}: ×2`);
      const notice = await waitFor(() => app.evaluate(box("[data-over-stock-notice]")), `${width}: the notice`);
      assert.ok(notice.left >= 0 && notice.right <= width, `${width}: the notice is inside the page`);
      if (phone) {
        const bar = await app.evaluate(box("[data-sell-bar]"));
        assert.ok(notice.top >= 0 && notice.bottom <= bar.top + 0.5, `the notice is in view above the bar (${notice.top} to ${notice.bottom}, bar ${bar.top})`);
      }
      await fits("the notice");
      await shot(`notice-${width}`);
      if (phone) {
        // The tiles fill the screen and go on below it: the notice lies over some, takes no tap and goes by itself,
        // after which it is over none.
        assert.equal(await app.evaluate(`(() => { const n = document.querySelector("[data-over-stock-notice]").getBoundingClientRect(); return !!document.elementFromPoint((n.left + n.right) / 2, (n.top + n.bottom) / 2).closest("[data-over-stock-notice]"); })()`), false, "a tap goes through the notice");
        await sleep(5000);
        assert.equal(await app.evaluate(TILES_UNDER_NOTICE), 0, "the notice covers no tile");
      }

      if (phone) await app.click("^Show this sale$");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("button")].filter((b) => b.offsetParent && /^Quantity /.test(b.getAttribute("aria-label") ?? "")).length === 2`), `${width}: two lines in the sale`);
      await fits("the lines");
    }
  });
});
