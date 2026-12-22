import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, checkBar, readSell } from "./helpers/sellBar.js";
import { REALISTIC_SHOP, TILES, checkTiles, printTiles, shootTiles } from "./helpers/sellTileProbe.js";

// The rows of phone Sell in a real shop (architect, 22 Dec 2026): sellSpaceV2 counts items WITHOUT stock, this one a
// shop with stock chips, a two-line name and long prices. With an empty sale and no strip, every item showing: at
// least 3 full tile rows above the bar at 340x667, and all 4 rows of the 8 items at 360x740, 393x852 and 412x915.
// Never loosen NEED when a tile grows: make the tile smaller.
// The rows with 2 items in the sale are printed, not asserted. Pictures: TILE_SHOTS_DIR (sellTileProbe.js).
const skip = !browser && "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const NEED = [[340, 667, 3], [360, 740, 4], [393, 852, 4], [412, 915, 4]];

test("20 with a real shop: 3 full tile rows at 340x667, 4 at 360x740, 393x852 and 412x915, nothing cut, the stock chip on one line", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { shop: REALISTIC_SHOP }, env: ENV }, async (app) => {
    const short = [];
    for (const [width, height, need] of NEED) {
      const at = `${width}x${height}`;
      await app.open("shop", width, height);
      await app.toSell();
      for (const inSale of [0, 2]) {
        if (inSale) { await addItem(app, "Bread"); await addItem(app, "Coffee"); }
        await app.allItems();
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 8`), `${at}: 8 tiles`);
        await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
        await sleep(300);
        const what = `${at}, ${inSale} in the sale`;
        const tiles = await app.evaluate(TILES);
        const s = await readSell(app);
        printTiles(tiles, what);
        console.log(`${what}: ${s.fullRows} full tile rows`);
        await shootTiles(app, `${width}${inSale ? "-in-sale" : ""}`);
        checkTiles(tiles, what);
        checkBar(s, what);
        assert.equal(s.strip, null, `${what}: no strip`);
        assert.equal(tiles.filter((tile) => tile.inSale).length, inSale, `${what}: the items in the sale`);
        // Collected, so one short width does not hide the numbers of the others.
        if (!inSale && s.fullRows < need) short.push(`${at}: ${s.fullRows} full tile rows, ${need} needed`);
      }
    }
    assert.deepEqual(short, [], "enough full tile rows at every width");
  });
});
