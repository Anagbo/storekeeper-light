import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Stock arrived with many counted items. It opens with 4 tiles on the phone and 12 on rail and wide, and Show more
// (rules_global.stock_arrived_layout). A search has no limit, so there upload run 2, ITEM 4 still counts: only the tiles
// near the screen are drawn, as on Sell, and they stand where they stand when every one is drawn.
const ITEMS = 300;
const LONG = "Extra long name of an item that arrived from the market in a very big carton with many small bottles";

const SEED = `
  const shopId = await openFreshShop();
  const now = Date.now();
  await db.products.bulkAdd(Array.from({ length: ${ITEMS} }, (_, index) => ({
    id: "item-" + index, shopId, deviceId: "seed-device", v: 1, name: index === 290 ? "Item 290 ${LONG}" : "Item " + String(index).padStart(3, "0"), category: "Other", active: true, trackStock: true,
    unit: "piece", defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 5000, createdAt: now, updatedAt: now, deletedAt: null
  })));`;

const TILES = `[...document.querySelectorAll("main [data-item-tile]")]`;
const DRAWN = `${TILES}.filter((tile) => tile.firstElementChild.checkVisibility({ contentVisibilityAuto: true })).length`;
// The boxes of the tiles in the window, with their names.
const BOXES = `${TILES}.map((tile) => { const { left, top, width, height } = tile.getBoundingClientRect(); return [tile.dataset.itemTile, ...[left, top, width, height].map((value) => Math.round(value * 2) / 2)]; }).filter(([, , top, , height]) => top + height > 0 && top < innerHeight)`;
const FRAMES = `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`;

for (const [width, height] of [[340, 700], [390, 844], [768, 1024], [1280, 800]]) {
  test(`Stock arrived with ${ITEMS} items at ${width}: only the tiles near the screen are drawn, and it looks and works the same`, { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 180_000 }, async () => {
    await withEdgeApp({ seeds: { many: SEED } }, async (app) => {
      await app.open("many", width, height);
      await app.menuRow("Items");
      await app.click("^Stock arrived$");
      const first = width < 768 ? 4 : 12;
      const tilesAre = (count) => waitFor(() => app.evaluate(`${TILES}.length === ${count}`), `${count} tiles`);
      await tilesAre(first);
      await app.evaluate(`document.querySelector("[data-sell-tiles-toggle]").click()`);
      await tilesAre(first + 8);
      await app.evaluate(`document.querySelector("[data-sell-tiles-less]").click()`);
      await tilesAre(first);

      // A search has no limit: this one matches every item.
      const field = `document.querySelector("main input[type=search], main input")`;
      const search = async (words) => {
        await app.evaluate(`(${field}.focus(), ${field}.select(), true)`);
        await app.type(words);
      };
      await search("item");
      await tilesAre(ITEMS);
      await app.evaluate(FRAMES);

      const drawn = await app.evaluate(DRAWN);
      assert.ok(drawn > 0 && drawn < ITEMS / 2, `${drawn} of ${ITEMS} tiles are drawn`);
      const names = await app.evaluate(`${TILES}.map((tile) => tile.dataset.itemTile)`);
      assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "the order");
      assert.equal(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "nothing overflows");

      // The same page with every tile drawn.
      const boxes = await app.evaluate(BOXES);
      assert.ok(boxes.length >= 6);
      await app.evaluate(`(() => { const style = document.createElement("style"); style.id = "all-drawn"; style.textContent = "[data-item-tile] { content-visibility: visible !important; }"; document.head.append(style); return true; })()`);
      await app.evaluate(FRAMES);
      assert.equal(await app.evaluate(DRAWN), ITEMS);
      assert.deepEqual(boxes, await app.evaluate(BOXES), "each tile has the place and the size it has when all are drawn");
      await app.evaluate(`(document.getElementById("all-drawn").remove(), true)`);

      // Far down: the tile is drawn, whole, and a tap makes its line.
      await app.evaluate(`(${TILES}.at(-1).scrollIntoView({ block: "center" }), true)`);
      await sleep(300);
      assert.equal(await app.evaluate(`${TILES}.at(-1).firstElementChild.checkVisibility({ contentVisibilityAuto: true })`), true);
      await app.click("^Item 299, ");
      await waitFor(() => app.evaluate(`!!document.querySelector('[data-stock-line="Item 299"]')`), "the line of the last item");
      assert.equal(await app.evaluate(`${TILES}.at(-1).querySelector("[data-count-badge]").textContent`), "+1");

      // Another search, and the line stays.
      await search("item 01");
      await tilesAre(10);
      assert.equal(await app.evaluate(DRAWN), 10);
      await app.click("^Item 011, ");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-line]").length === 2`), "two lines");

      // Without a search: the first ones and the two with a line, A to Z.
      await app.evaluate(`(() => { const input = ${field}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ""); input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      const withLines = width < 768 ? ["Item 011", "Item 299"] : ["Item 299"];
      await tilesAre(first + withLines.length);
      assert.deepEqual((await app.evaluate(`${TILES}.map((tile) => tile.dataset.itemTile)`)).slice(first), withLines);

      // Back leaves the screen.
      await app.click("^Back$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-stock-line]")`), "the screen before");
    });
  });
}
