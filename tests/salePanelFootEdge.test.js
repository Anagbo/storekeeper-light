import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { assertPanel, itemName, lineCount, openSell, read, scrollLines, scrollPage, SEEDS, tapTile, WIDE_SIZES } from "./helpers/salePanel.js";
import { picture } from "./helpers/uploadScreen.js";
import { atEverySize } from "./helpers/uploadSizes.js";

// SLOW tier. rules_global.sell_tiles_four point 14 (29 Dec 2026), real Edge: in the sale panel of rail and wide Sell only
// the sale lines scroll. Customer and This sale stand above them, Total, How is it paid, the button and its line below, all
// in view before anything is scrolled, with 0 to 15 lines, with and without price levels. In a window too low for two
// whole lines the panel scrolls as a whole and its button stays.
// With $env:UPLOAD_PICTURES = "1" the pictures are kept too.
const skip = browser ? false : "no browser";

for (const name of ["plain", "levels"]) {
  test(`${name}: with 0, 1, 3, 6 and 15 lines Total and the button are in view, only the lines scroll`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      await openSell(app, name);
      let there = 0;
      for (const count of [0, 1, 3, 6, 15]) {
        for (; there < count; there += 1) {
          await tapTile(app, itemName(there + 1));
          await lineCount(app, there + 1);
          const now = await read(app);
          assert.ok(now.seen[there], `${name}: the new line ${there + 1} comes into view (${JSON.stringify([now.lines[there], now.view])})`);
        }
        await atEverySize(app, async (size) => {
          const where = `${name}, ${count} lines, ${size}`;
          await scrollPage(app, 0);
          await scrollLines(app, 0);
          const start = await read(app);
          assertPanel(start, where);
          // Only the window of 600px is too low for two whole lines.
          if (size !== "1280x600") assert.equal(start.whole, false, `${where}: only the lines scroll ${JSON.stringify(start.view)}`);
          const seen = start.seen.filter(Boolean).length;
          if (count) console.log(`${where}: ${seen} whole lines in view, ${Math.round(start.view.bottom - start.view.top)}px for them${start.whole ? ", the panel scrolls as a whole" : ""}`);
          if (!start.whole) assert.ok(seen >= Math.min(2, count), `${where}: two whole lines at least`);
          if (!start.whole && count <= 1) assert.ok(start.linesOver <= 0, `${where}: as low as its content`);
          await picture(app, `sale-${name}-${count}-${size}`);
          if (count < 6) return;

          await scrollLines(app, 1);
          const end = await read(app);
          assertPanel(end, `${where}, the lines at their end`);
          // As a whole: at its end the panel shows Total and what is under it; the last line is reached on the way.
          if (end.whole) {
            assert.ok(end.total && end.paid.every(Boolean), `${where}: Total and the tiles are reached`);
            await app.evaluate(`([...document.querySelectorAll("[data-sale-line]")].at(-1).scrollIntoView({ block: "nearest" }), true)`);
            assert.ok((await read(app)).seen.at(-1), `${where}: the last line is reached`);
          } else assert.ok(end.seen.at(-1), `${where}: the last line is reached`);
          if (count === 15) await picture(app, `sale-${name}-${count}-${size}-end`);

          // A quantity that changes from a tile, far up and far down.
          for (const n of [1, count]) {
            await scrollLines(app, n === 1 ? 1 : 0);
            await tapTile(app, itemName(n));
            await sleep(60);
            const now = await read(app);
            assert.ok(now.seen[n - 1], `${where}: line ${n} comes into view as its quantity changes (${JSON.stringify([now.lines[n - 1], now.view])})`);
            assertPanel(now, `${where}, line ${n} changed`);
          }
          // The page scrolled: the panel keeps its height, and stays in view.
          const before = await read(app);
          await scrollPage(app, 1);
          const down = await read(app);
          assertPanel(down, `${where}, the page at its end`);
          assert.ok(Math.abs(down.panel.height - before.panel.height) < 1, `${where}: the panel keeps its height`);
        }, WIDE_SIZES);
      }
    });
  });
}
