import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, readSell, sellSeed } from "./helpers/sellBar.js";
import { REALISTIC_SHOP, TILES, checkTiles, printTiles, shootTiles } from "./helpers/sellTileProbe.js";

// The Sell item tiles (rules_global.visual_system point 7) measured in real Edge at 340x667, 360x740 and 393x852:
// tile width, own height, avatar, how many lines the name takes, and whether the stock chip sits beside the price.
// Checked: 48px or taller, 17px text, no avatar, no name, price or chip cut, the chip never wrapped, nothing sideways.
// The sizes are printed. TILE_SHOTS_DIR=<folder> also saves pictures (TILE_SHOTS_NAME names the set).
const skip = !browser && "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740], [393, 852]];
const SEEDS = { mixed: REALISTIC_SHOP, plain: sellSeed(30) };

test("Sell item tiles at 340, 360 and 393: 48px or taller, 17px text, nothing cut, the stock chip never wrapped", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await app.open("mixed", width, height);
      await app.toSell();
      await app.allItems();
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 8`), `${at}: 8 tiles`);
      await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
      await sleep(300);
      const tiles = await app.evaluate(TILES);
      printTiles(tiles, at);
      await shootTiles(app, width);
      checkTiles(tiles, at);
      assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${at}: nothing sideways`);

      // No stock chip, and in the sale: the room kept for the count badge takes from the name.
      await app.open("plain", width, height);
      await app.toSell();
      await app.allItems();
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 30`), `${at}: 30 tiles`);
      await addItem(app, "Item 01");
      await addItem(app, "Item 02");
      await app.allItems();
      await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
      const plain = (await app.evaluate(TILES)).slice(0, 4);
      printTiles(plain, `${at} no chip`);
      console.log(`${at} no chip: ${(await readSell(app)).fullRows} full tile rows, 2 in the sale`);
      await shootTiles(app, `${width}-in-sale`);
      checkTiles(plain, `${at} no chip`);
      assert.deepEqual(plain.map((tile) => tile.inSale), [true, true, false, false], `${at}: Item 01 and Item 02 are in the sale`);
    }
  });
});
