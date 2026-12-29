import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { picture, shopItems } from "./helpers/uploadScreen.js";
import { assertFits, atEverySize, isTable, LAYOUT, SIZES } from "./helpers/uploadSizes.js";

// rules_global.items_page points 3 and 4 at every size of rules_global.screen_sizes, in a real browser. On the phone Add
// from starter list and Upload items end the list, one under the other; on rail and wide they and Show more, Show less
// stand in a foot under the rows that never scrolls away. A shop with no items has one panel with three equal buttons.
// With $env:UPLOAD_PICTURES = "1" each state is also kept as a picture in agent-handoff/pictures/upload3.

const BUTTONS = `(() => {
  const round = Math.round;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const words = range.getBoundingClientRect();
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height), text: el.textContent.trim(), icon: !!el.querySelector("svg"), border: getComputedStyle(el).borderTopStyle, inside: words.left >= r.left + 1 && words.right <= r.right - 1, spare: Math.min(words.left - r.left, r.right - words.right) };
  };
  const all = (selector) => [...document.querySelectorAll(selector)].map(box);
  const rowsBox = document.querySelector("[data-items-rows]");
  const foot = document.querySelector("[data-items-foot]");
  // What would be free at each side of the starter list button with its long words.
  const starter = document.querySelector("[data-items-foot] [data-starter-list]");
  const pen = document.createElement("canvas").getContext("2d");
  if (starter) { const look = getComputedStyle(starter); pen.font = look.fontWeight + " " + look.fontSize + " " + look.fontFamily; }
  const list = document.querySelector("[data-items-list]");
  return {
    longWords: starter && pen.measureText("Add from starter list").width, longFree: starter && (starter.getBoundingClientRect().width - pen.measureText("Add from starter list").width) / 2,
    listWidth: list && round(list.getBoundingClientRect().width),
    labelLines: [...document.querySelectorAll("main [data-count-tile-label]")].map((el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => round(r.top / 4))).size; }),
    end: all("[data-list-end] button"), more: all("main [data-list-buttons] button"),
    foot: foot && box(foot), rowsBox: rowsBox && box(rowsBox), rows: all("main [data-item-row]"),
    panel: all("[data-items-none-buttons] button"), pageBottom: round(document.querySelector("[data-page-area]").getBoundingClientRect().bottom),
    starters: [...document.querySelectorAll("main button")].filter((el) => /starter list/i.test(el.textContent) && !el.closest("[data-list-end], [data-items-none-buttons]")).length
  };
})()`;

// Two buttons in one row, or one alone as wide as the row; 48px high, the words on one line and inside.
function assertFootRow(buttons, foot, where) {
  assert.equal(new Set(buttons.map(({ top }) => top)).size, 1, `${where}: one row`);
  assert.equal(buttons[0].left, foot.left, where);
  assert.equal(buttons.at(-1).right, foot.right, `${where}: the whole row`);
  assert.ok(Math.abs(buttons[0].width - buttons.at(-1).width) <= 1, `${where}: equal widths`);
  for (const { text, height, inside } of buttons) {
    assert.equal(height, 48, `${where}: ${text}`);
    assert.ok(inside, `${where}: the words ${text} fit`);
  }
}

const scrollRows = (app, part) => app.evaluate(`(() => { const box = document.querySelector("[data-items-rows]"); box.scrollTop = (box.scrollHeight - box.clientHeight) * ${part}; return true; })()`);
const rowsInView = ({ rows, rowsBox }) => rows.filter(({ top, bottom }) => top >= rowsBox.top && bottom <= rowsBox.bottom).length;

test("Items with 0, 1 and 7 items: where the buttons are", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { none: shopItems(0), one: shopItems(1), seven: shopItems(7) } }, async (app) => {
    for (const [name, count] of [["none", 0], ["one", 1], ["seven", 7]]) {
      await app.open(name, 340, 667);
      await app.tab("Items");
      await atEverySize(app, async (size, width) => {
        const where = `items ${count} ${size}`;
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-items]")`), where);
        assertFits(await app.evaluate(LAYOUT), where);
        if (count < 7) await picture(app, `items-${count}-${size}`);
        const { end, more, foot, panel, starters, longWords, longFree, listWidth, labelLines } = await app.evaluate(BUTTONS);
        assert.equal(starters, 0, `${where}: the starter list is nowhere else`);
        if (count === 0) {
          assert.equal(foot, null, where);
          assert.deepEqual(panel.map(({ text }) => text), ["Add from starter list", "Upload items", "+ New item"], where);
          assert.equal(new Set(panel.map(({ width: w }) => w)).size, 1, `${where}: one width`);
          assert.equal(new Set(panel.map(({ top }) => top)).size, isTable(size) ? 1 : 3, `${where}: beside each other from 1280px, stacked below it`);
          if (width === 768 || width === 1032) assert.ok(panel[0].width <= 340, where);
          return;
        }
        const rail = width >= 768 && !isTable(size);
        // The short words where the long ones would have less than 12px free at each side.
        assert.deepEqual(end.map(({ text, border, icon }) => [text, border, icon]), [[width >= 768 && longFree < 12 ? "Starter list" : "Add from starter list", "dashed", false], ["Upload items", "dashed", !rail]], `${where}: ${longFree}px free`);
        if (width >= 768) {
          console.log(`${where}: list ${listWidth}px, the long words ${Math.round(longWords * 10) / 10}px, ${Math.round(longFree * 10) / 10}px free at each side: ${end[0].text}`);
          assert.ok(end[0].spare >= 12, `${where}: 12px at each side of ${end[0].text}`);
          if (rail) assert.equal(listWidth, width >= 1000 ? 340 : 260, `${where}: the list`);
          if (width >= 1000) assert.deepEqual(new Set(labelLines), new Set([1]), `${where}: the count tiles' words on one line`);
          assertFootRow(end, foot, where);
          if (count === 1) assert.equal(more.length, 0, `${where}: no row for Show more`);
          return;
        }
        assert.equal(foot, null, `${where}: no foot on the phone`);
        assert.ok(end[0].bottom < end[1].top, `${where}: one under the other`);
        assert.equal(more.length, count === 7 ? 1 : 0, where);
        for (const button of [...more, ...end]) assert.deepEqual([button.left, button.right], [end[0].left, end[0].right], `${where}: one width`);
        const free = await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = area.scrollHeight; return document.querySelector("main [data-pinned-bar]").getBoundingClientRect().top - document.querySelector("[data-list-end]").getBoundingClientRect().bottom; })()`);
        assert.ok(free >= 0, `${where}: at the end of the list both buttons are above the bar (${free}px)`);
        if (count === 7) await picture(app, `items-7-${size}-end`);
      });
    }
  });
});

test("216 items on rail and wide, three taps on Show more: only the rows scroll, over a foot that stays", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { many: shopItems(216) } }, async (app) => {
    await app.open("many", 768, 1024);
    await app.tab("Items");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-foot]")`), "the foot");
    const sizes = [...SIZES.filter(([, width]) => width >= 768), ["1280x600", 1280, 600]];
    const few = [];
    await atEverySize(app, async (size) => {
      const where = `216 items ${size}`;
      await app.evaluate(`(document.querySelector("[data-show-less]")?.click(), true)`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-show-less]")`), `${where}: Show less gone`);
      await sleep(100);
      const start = await app.evaluate(BUTTONS);
      assert.deepEqual(start.more.map(({ text }) => text), ["Show more"], where);
      assertFootRow(start.more, start.foot, `${where}: Show more alone`);
      for (let tap = 1; tap <= 3; tap += 1) {
        await app.evaluate(`(document.querySelector("[data-show-more]").click(), true)`);
        await sleep(60);
      }
      assertFits(await app.evaluate(LAYOUT), where);
      const open = await app.evaluate(BUTTONS);
      assert.equal(open.rows.length, start.rows.length + 15, where);
      assert.deepEqual(open.more.map(({ text }) => text), ["Show more", "Show less"], where);
      assertFootRow(open.more, open.foot, where);
      assertFootRow(open.end, open.foot, where);
      assert.ok(open.more[0].bottom <= open.end[0].top, `${where}: two rows`);
      for (const part of [0, 0.5, 1]) {
        await scrollRows(app, part);
        const now = await app.evaluate(BUTTONS);
        assert.deepEqual([now.foot.top, now.foot.bottom], [open.foot.top, open.foot.bottom], `${where}: the foot stays`);
        assert.ok(now.foot.bottom <= now.pageBottom, `${where}: the foot is in view`);
        assert.ok(now.rowsBox.bottom <= now.foot.top, `${where}: no row is behind the foot`);
        if (part === 1) assert.ok(now.rows.at(-1).bottom <= now.rowsBox.bottom, `${where}: the last row is whole`);
        else await picture(app, `items-216-${size}${part ? "-scrolled" : ""}`);
      }
      // The keyboard: a row below what shows, then one above it.
      await scrollRows(app, 0);
      for (const at of [open.rows.length - 2, 0]) {
        await app.evaluate(`(document.querySelectorAll("main [data-item-row]")[${at}].focus({ preventScroll: true }), true)`);
        const now = await app.evaluate(BUTTONS);
        assert.ok(now.rows[at].top >= now.rowsBox.top && now.rows[at].bottom <= now.rowsBox.bottom, `${where}: the row with the focus is in view`);
      }
      const seen = rowsInView(await app.evaluate(BUTTONS));
      console.log(`${where}: ${seen} whole rows in view, the rows have ${open.rowsBox.height}px`);
      if (seen < 2) few.push(size);
      // Without a match no foot.
      await app.evaluate(`(document.querySelector("[data-items-list] input").focus(), true)`);
      await app.type("zzz");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-items-foot]") && !document.querySelector("[data-item-row]")`), `${where}: nothing under the empty line`);
      for (let key = 0; key < 3; key += 1) {
        await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      }
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-foot]")`), `${where}: the foot is back`);
    }, sizes);
    assert.deepEqual(few, [], "at least two rows are in view");
  });
});
