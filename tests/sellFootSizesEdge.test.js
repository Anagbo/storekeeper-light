import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { picture, shopItems } from "./helpers/uploadScreen.js";
import { atEverySize, LAYOUT, SIZES } from "./helpers/uploadSizes.js";

// rules_global.sell_tiles_four point 13 (29 Dec 2026) on rail and wide, in a real browser: + New item, + Other amount, Show
// more and Show less stand in a foot of the item column: right under the tiles while they fit, at the bottom of the window
// when they do not, and never over a tile. With 4, 20 and 60 tiles, and with 15 lines in the sale.
// With $env:UPLOAD_PICTURES = "1" each state is also kept as a picture in agent-handoff/pictures/upload3.

const WIDE_SIZES = [...SIZES.filter(([, width]) => width >= 768), ["1280x600", 1280, 600]];

const READ = `(() => {
  const round = Math.round;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const words = range.getBoundingClientRect();
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height), text: el.textContent.replace(/\\s+/g, " ").trim(), inside: words.left >= r.left + 1 && words.right <= r.right - 1 };
  };
  const all = (selector) => [...document.querySelectorAll(selector)].map(box);
  const area = document.querySelector("[data-page-area]");
  const panel = document.querySelector("[data-sale-panel]");
  return {
    foot: box(document.querySelector("[data-sell-foot]")), rows: [...document.querySelectorAll("[data-sell-foot] > div")].map((row) => [...row.children].map(box)),
    tiles: all("[data-item-tile]"), pills: all("[data-tile-less]"), helper: box(document.querySelector("[data-sell-foot]").previousElementSibling),
    stuck: box(document.querySelector("[data-sell-items-wide] [data-sell-stuck]")), panel: box(panel),
    column: box(document.querySelector("[data-sell-items-wide]").firstElementChild), pageBottom: round(area.getBoundingClientRect().bottom),
    others: [...document.querySelectorAll("[data-sell-items-wide] button")].filter((el) => /New item|Other amount|Show more|Show less/.test(el.textContent) && !el.closest("[data-sell-foot]")).length
  };
})()`;

// A tile has its name and price on lines of their own, so of the shared checks only the width applies here.
function assertFits(layout, where) {
  assert.ok(layout.pageWide <= layout.innerWidth && layout.areaOver <= 0, `${where}: nothing runs over sideways (${layout.pageWide} of ${layout.innerWidth}, ${layout.areaOver})`);
}

const press = (app, selector) => app.evaluate(`(document.querySelector(${JSON.stringify(selector)})?.click(), true)`);
const scrollTo = (app, part) => app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = (area.scrollHeight - area.clientHeight) * ${part}; return true; })()`);
async function tilesAre(app, count, where) {
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === ${count}`), `${where}: ${count} tiles`);
  await sleep(60);
}
async function key(app, name, code, modifiers = 0) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, modifiers });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code, modifiers });
  await sleep(80);
}

// The rows of the foot: 48px, equal widths, the whole row, the words inside. Two beside each other, one per line at 768.
function assertRows(seen, words, width, where) {
  assert.deepEqual(seen.rows.map((row) => row.map(({ text }) => text)), words, where);
  assert.equal(seen.others, 0, `${where}: these buttons are nowhere else`);
  const inner = { left: seen.stuck.left + 8, right: seen.stuck.right - 8 };
  for (const row of seen.rows) {
    assert.equal(new Set(row.map(({ top }) => top)).size, width === 768 ? row.length : 1, `${where}: ${width === 768 ? "one per line" : "one line"}`);
    for (const { text, height, inside, width: own } of row) {
      assert.equal(height, 48, `${where}: ${text}`);
      assert.ok(inside, `${where}: the words ${text} fit`);
      assert.ok(Math.abs(own - row[0].width) <= 1, `${where}: equal widths`);
    }
    assert.ok(Math.abs(row[0].left - inner.left) <= 1 && Math.abs(row.at(-1).right - inner.right) <= 1, `${where}: as wide as Find item (${JSON.stringify([row, inner])})`);
  }
}

// Right under the tiles and their helper line, or at the bottom of the window.
function assertPlace(seen, where) {
  assert.ok(seen.foot.bottom <= seen.pageBottom + 1, `${where}: the foot is in view (${seen.foot.bottom} of ${seen.pageBottom})`);
  const gap = seen.foot.top - seen.helper.bottom;
  assert.ok((gap >= 0 && gap <= 16) || Math.abs(seen.foot.bottom - seen.pageBottom) <= 1, `${where}: under the tiles or at the bottom (${gap}px under them, ends at ${seen.foot.bottom} of ${seen.pageBottom})`);
}

const wholeRows = ({ tiles, stuck, foot }) => new Set(tiles.filter(({ top, bottom }) => top >= stuck.bottom && bottom <= foot.top).map(({ top }) => top)).size;

async function openSell(app) {
  await app.open("many", 768, 1024);
  await app.tab("Sell");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sell-foot]")`), "Sell with its foot");
}

test("Sell on rail and wide with 4, 20 and 60 tiles: the foot is under them, then stays while they scroll", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { many: shopItems(60) } }, async (app) => {
    await openSell(app);
    const few = [];
    await atEverySize(app, async (size, width) => {
      const at = `sell ${size}`;
      await press(app, "[data-sell-tiles-less]");
      await scrollTo(app, 0);
      await tilesAre(app, 4, at);
      const four = await app.evaluate(READ);
      assertFits(await app.evaluate(LAYOUT), `${at}, 4 tiles`);
      assertRows(four, [["+ New item", "+ Other amount"], ["Show more"]], width, `${at}, 4 tiles`);
      assertPlace(four, `${at}, 4 tiles`);
      if (size !== "1280x600") assert.ok(four.foot.top - four.helper.bottom <= 16, `${at}, 4 tiles: directly under them, no gap (${JSON.stringify([four.helper, four.foot])})`);
      await picture(app, `sell-4-${size}`);

      await press(app, "[data-sell-tiles-toggle]");
      await tilesAre(app, 12, at);
      await press(app, "[data-sell-tiles-toggle]");
      await tilesAre(app, 20, at);
      const twenty = await app.evaluate(READ);
      assertFits(await app.evaluate(LAYOUT), `${at}, 20 tiles`);
      assertRows(twenty, [["+ New item", "+ Other amount"], ["Show more", "Show less"]], width, `${at}, 20 tiles`);
      assertPlace(twenty, `${at}, 20 tiles`);
      await picture(app, `sell-20-${size}`);

      for (let count = 28; count <= 60; count += 8) {
        await press(app, "[data-sell-tiles-toggle]");
        await tilesAre(app, count, at);
      }
      assertRows(await app.evaluate(READ), [["+ New item", "+ Other amount"], ["Show less"]], width, `${at}, 60 tiles`);
      const seenRows = [];
      for (const part of [0, 0.5, 1]) {
        await scrollTo(app, part);
        const now = await app.evaluate(READ);
        assert.ok(Math.abs(now.foot.bottom - now.pageBottom) <= 1, `${at}, scrolled ${part}: the foot stays at the bottom (${now.foot.bottom} of ${now.pageBottom})`);
        // Unscrolled the panel still starts under the page's title (point 11, not changed here).
        if (part) assert.ok(now.panel.top >= 0 && now.panel.bottom <= now.pageBottom, `${at}, scrolled ${part}: the sale panel is in view`);
        seenRows.push(wholeRows(now));
        if (part === 1) assert.ok(now.tiles.at(-1).bottom <= now.helper.top && now.helper.bottom <= now.foot.top, `${at}: at the end the last tile and the line after it are above the foot`);
      }
      await picture(app, `sell-60-${size}-end`);
      console.log(`${at}: whole tile rows in view at the top, the middle and the end: ${seenRows.join(", ")}`);
      if (Math.min(...seenRows) < 2) few.push(`${size}: ${seenRows.join(", ")}`);

      // The keyboard, down past the foot and up past Find item: the tile with the focus is whole and free.
      await scrollTo(app, 0);
      const focused = `(() => { const r = document.activeElement.getBoundingClientRect(); return { tile: document.activeElement.dataset.itemTile ?? null, top: Math.round(r.top), bottom: Math.round(r.bottom) }; })()`;
      await app.evaluate(`(document.querySelectorAll("[data-item-tile]")[0].focus({ preventScroll: true }), true)`);
      for (let step = 1; step <= 59; step += 1) {
        await key(app, "Tab", 9);
        const now = await app.evaluate(READ), on = await app.evaluate(focused);
        assert.ok(on.tile && on.top >= now.stuck.bottom - 1 && on.bottom <= now.foot.top + 1, `${at}, Tab ${step}: ${on.tile} is in view (${on.top} to ${on.bottom}, between ${now.stuck.bottom} and ${now.foot.top})`);
        // Down to the end at one size of each kind is enough: 20 steps elsewhere pass the foot.
        if (step === 20 && !["768", "1280x600"].includes(size)) break;
      }
      for (let step = 1; step <= 12; step += 1) await key(app, "Tab", 9, 8);
      const back = await app.evaluate(READ), up = await app.evaluate(focused);
      assert.ok(up.tile && up.top >= back.stuck.bottom - 1 && up.bottom <= back.foot.top + 1, `${at}, back with Shift and Tab: in view (${JSON.stringify([up, back.stuck, back.foot])})`);

      // While searching: the first row alone, as before.
      await app.evaluate(`(document.querySelector("[data-sell-stuck] input").focus(), true)`);
      await app.type("zzz");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-item-tile]")`), `${at}: no match`);
      assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-sell-foot] button")].map((el) => el.textContent.replace(/\\s+/g, " ").trim())`), ["+ New item", "+ Other amount"], `${at}: searching`);
      for (let count = 0; count < 3; count += 1) await key(app, "Backspace", 8);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), `${at}: the tiles again`);
    }, WIDE_SIZES);
    assert.deepEqual(few, [], "at least two tile rows are in view");
  });
});

test("Sell on rail and wide with 15 lines in the sale: the foot, the Less pills and the sale panel", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { many: shopItems(60) } }, async (app) => {
    await openSell(app);
    await press(app, "[data-sell-tiles-toggle]");
    await tilesAre(app, 12, "15 lines");
    await press(app, "[data-sell-tiles-toggle]");
    await tilesAre(app, 20, "15 lines");
    for (let index = 0; index < 15; index += 1) {
      await app.evaluate(`(document.querySelectorAll("[data-item-tile]")[${index}].click(), true)`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-tile-less]").length === ${index + 1}`), `line ${index + 1}`);
    }
    await atEverySize(app, async (size) => {
      const where = `15 lines ${size}`;
      await sleep(100);
      assertFits(await app.evaluate(LAYOUT), where);
      for (const part of [0, 1]) {
        await scrollTo(app, part);
        const now = await app.evaluate(READ);
        assertPlace(now, `${where}, scrolled ${part}`);
        assert.equal(now.pills.length, 15, where);
        if (part === 1) {
          assert.ok(now.panel.top >= 0 && now.panel.bottom <= now.pageBottom, `${where}: the sale panel is in view`);
          assert.ok(now.tiles.at(-1).bottom <= now.foot.top, `${where}: the last tile is above the foot`);
        }
        await picture(app, `sell-15-lines-${size}${part ? "-end" : ""}`);
      }
      // Every pill can be reached: scrolled into view it takes the tap itself, not the foot or the rows at the top.
      const hidden = await app.evaluate(`[...document.querySelectorAll("[data-tile-less]")].filter((pill) => {
        pill.scrollIntoView({ block: "center" });
        const r = pill.getBoundingClientRect();
        return !pill.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }).map((pill) => pill.dataset.tileLess)`);
      assert.deepEqual(hidden, [], `${where}: every Less pill is free`);
    }, WIDE_SIZES);
  });
});
