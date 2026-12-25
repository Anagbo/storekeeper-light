import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { LONG, seedLists } from "./helpers/headingsShop.js";
import { ENV } from "./helpers/lookChecks.js";
import { checkStrips, stripCounts, STRIPS } from "./helpers/stripChecks.js";

// SLOW tier. rules_global.strips in real Edge at 340 and 1280: every list the module draws, with ordinary names, a name of
// 40 characters and an amount of ₵99,999.00: white strips on the tinted card, 15px and 13px text, no split word, columns
// that end at one place; with a line around the strips at S=0. SHOTS=<folder> keeps a picture of every page and look.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEEDS = {
  shop: `await (${seedLists})(${JSON.stringify(LONG)}, 9999900);`
};
const EACH_LOAD = `const { applyPalette } = await import("./src/theme/applyPalette.js");
const { applyRowStripe } = await import("./src/theme/rowStripe.js");
window.__look = (palette, percent) => { applyPalette(palette); applyRowStripe(String(percent)); return true; };`;

const LOOKS = [["default", 7], ["earth", 7], ["earth", 0], ["charcoal", 15]];

// [name, seed, how it is opened, the cards that have to be there with their strips, and more at 1280 only]
const PAGES = [
  ["my-money", "shop", (app) => app.tab("Money"), { "Sales by seller": 3 }]
];

test("every strip list at 340 and 1280, in Green, Earth, without a tint and at the strongest", { skip, timeout: 900_000 }, async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    for (const [name, seed, open, cards, wideCards = {}] of PAGES) {
      for (const [width, height] of [[340, 2600], [1280, 1600]]) {
        const wanted = { ...cards, ...(width === 1280 ? wideCards : {}) };
        await app.open(seed, width, height);
        await open(app, width);
        const has = (page) => page && Object.entries(wanted).every(([title, count]) => stripCounts(page)[title] === count);
        await waitFor(async () => has(await app.evaluate(STRIPS)), `${name}, ${width}px: ${JSON.stringify(wanted)}`);
        for (const [palette, percent] of LOOKS) {
          await app.evaluate(`__look(${JSON.stringify(palette)}, ${percent})`);
          const page = await app.evaluate(STRIPS);
          if (SHOTS) {
            await app.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
            const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
            writeFileSync(join(SHOTS, `${name}-${width}-${palette}-${percent}.png`), Buffer.from(data, "base64"));
          }
          assert.ok(has(page), `${name}, ${width}px: its strips`);
          checkStrips(`${name}, ${width}px, ${palette} at ${percent}`, page, { palette, percent });
        }
      }
    }
  });
});
