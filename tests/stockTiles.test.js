import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_STOCK_TILES, nextStockLimit, shownStockTiles } from "../src/pos/stockTiles.js";

// rules_global.stock_arrived_layout points 2 and 3: a few tiles at first, 8 more each time, an item with a line always.
const items = Array.from({ length: 30 }, (_, index) => index);
const lines = (...numbers) => (item) => numbers.includes(item);

test("4 tiles on the phone and 12 from 768px, and every item with a line in its own place", () => {
  assert.deepEqual(FIRST_STOCK_TILES, { phone: 4, wide: 12 });
  assert.deepEqual(shownStockTiles(items, 4, lines()), [0, 1, 2, 3]);
  assert.deepEqual(shownStockTiles(items, 4, lines(2, 9, 25)), [0, 1, 2, 3, 9, 25]);
  assert.deepEqual(shownStockTiles(items.slice(0, 3), 4, lines()), [0, 1, 2], "fewer items than tiles");
});

test("Show more brings 8 more tiles, also when some of the next ones show already for their line", () => {
  for (const hasLine of [lines(), lines(5, 6, 25)]) {
    const before = shownStockTiles(items, 4, hasLine);
    const after = shownStockTiles(items, nextStockLimit(items, 4, hasLine, 8), hasLine);
    assert.equal(after.length, before.length + 8);
    assert.ok(before.every((item) => after.includes(item)));
  }
});

test("the last step shows what is left and stops at the end", () => {
  assert.equal(nextStockLimit(items, 28, lines(), 8), 30);
  assert.equal(nextStockLimit(items, 30, lines(), 8), 30);
  assert.equal(nextStockLimit([], 4, lines(), 8), 4);
});
