import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { picture } from "./helpers/uploadScreen.js";
import { assertFits, atEverySize, LAYOUT, SIZES } from "./helpers/uploadSizes.js";
import { DAY, daysAgo, openStockArrived, setDay, stockShop, typedDay, typeInto } from "./helpers/uploadStock.js";

// rules_global.stock_arrived_layout at the sizes of rules_global.screen_sizes and in a low window: two parts on rail and
// wide, nothing cut, and with 12 lines Save and Arrived on are in view, wherever the lines and the page are scrolled to.
// With $env:UPLOAD_PICTURES = "1" each state is kept as a picture in agent-handoff/pictures/upload4.

const ALL_SIZES = [...SIZES, ["1280x600", 1280, 600]];
const TILES = `[...document.querySelectorAll("[data-item-tile]")]`;
const tilesAre = (app, count) => waitFor(() => app.evaluate(`${TILES}.length === ${count}`), `${count} tiles`);
const linesAre = (app, count) => waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-line]").length === ${count}`), `${count} lines`);
const tap = (app, name) => app.evaluate(`(document.querySelector('[data-item-tile="${name}"]').click(), true)`);

const PARTS = `(() => {
  const box = (selector) => { const el = document.querySelector(selector); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const area = document.querySelector("[data-page-area]").getBoundingClientRect();
  const save = [...document.querySelectorAll("main button")].find((el) => /^Save/.test(el.textContent.trim())).getBoundingClientRect();
  return {
    area: { top: area.top, bottom: area.bottom }, save: { top: save.top, bottom: save.bottom },
    date: box("[data-arrived-on]"), foot: box("[data-sell-foot]"), panel: box("[data-stock-panel]"), lines: box("[data-stock-lines]"),
    title: document.querySelector("#this-delivery")?.textContent ?? null, empty: document.querySelector("[data-stock-empty]")?.textContent ?? null,
    hint: box("#stock-arrived-why"), upload: box("[data-upload-stock]"), find: box("[data-sell-stuck] input"),
    tileColumns: new Set(${TILES}.map((tile) => Math.round(tile.getBoundingClientRect().left))).size,
    lineBoxes: [...document.querySelectorAll("[data-stock-line]")].map((line) => { const r = line.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })
  };
})()`;
const inView = (part, { area }, where) => assert.ok(part && part.top >= area.top - 0.5 && part.bottom <= area.bottom + 0.5, `${where}: ${JSON.stringify(part)} of ${JSON.stringify(area)}`);

async function assertStock(app, where, { lines = 0 } = {}) {
  const wide = await app.evaluate("innerWidth >= 768");
  assertFits(await app.evaluate(LAYOUT), where);
  const parts = await app.evaluate(PARTS);
  inView(parts.save, parts, `${where}: Save`);
  assert.equal(parts.lineBoxes.length, lines, where);
  assert.equal(new Set(parts.lineBoxes.map(String)).size, lines ? 1 : 0, `${where}: the lines are in line`);
  assert.equal(parts.date !== null, wide || lines > 0, `${where}: Arrived on, on the phone only with a line`);
  assert.deepEqual([parts.title, parts.empty], wide ? ["This delivery", lines ? null : "Nothing in this delivery yet."] : [null, null], where);
  if (!wide) return parts;
  // As on Sell: a long name takes two lines at most (the button says all of it).
  const names = await app.evaluate(`${TILES}.map((tile) => { const name = tile.querySelector("[data-tile-name]"); return [tile.dataset.itemTile, Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight)), tile.getAttribute("aria-label").startsWith(tile.dataset.itemTile + ", ")]; })`);
  assert.deepEqual(names.filter(([, rows, whole]) => rows > 2 || !whole), [], `${where}: names of at most two lines`);
  inView(parts.date, parts, `${where}: Arrived on`);
  assert.ok(parts.panel.left > (parts.find ?? parts.hint).right, `${where}: two parts`);
  if (parts.foot) inView(parts.foot, parts, `${where}: the foot under the items`);
  if (!lines) return parts;
  // At each end of the lines, with the page at its start and at its end.
  for (const page of [0, 1e6]) {
    for (const at of [0, 1e6]) {
      const now = await app.evaluate(`(() => { document.querySelector("[data-page-area]").scrollTop = ${page}; for (const el of document.querySelectorAll("[data-stock-panel], [data-stock-lines]")) el.scrollTop = ${at}; return ${PARTS}; })()`);
      inView(now.save, now, `${where}: Save, page ${page}, lines ${at}`);
      inView(now.date, now, `${where}: Arrived on, page ${page}, lines ${at}`);
    }
  }
  const last = await app.evaluate(`(() => { const r = [...document.querySelectorAll("[data-stock-line]")].at(-1).getBoundingClientRect(); const helper = document.querySelector("[data-stock-lines] > [data-paid-helper]:last-child").getBoundingClientRect(); return { top: r.top, bottom: r.bottom, helperTop: helper.top, helperBottom: helper.bottom, foot: document.querySelector("[data-stock-foot]").getBoundingClientRect().top }; })()`);
  // The helper text scrolls with the lines, after the last one.
  assert.ok(last.bottom <= last.helperTop && last.helperTop - last.bottom <= 12 && last.helperBottom <= last.foot + 0.5, `${where}: the last line and the helper text can be read whole ${JSON.stringify(last)}`);
  await picture(app, `${where.replaceAll(" ", "-")}-end`);
  await app.evaluate(`(() => { document.querySelector("[data-page-area]").scrollTop = 0; for (const el of document.querySelectorAll("[data-stock-panel], [data-stock-lines]")) el.scrollTop = 0; return true; })()`);
  return parts;
}

const skip = browser ? false : "no browser";

test("Stock arrived at every size: nothing tapped, 2 lines and 12 lines", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { shop: stockShop() } }, async (app) => {
    await app.open("shop", 1280, 800);
    await openStockArrived(app);
    await tilesAre(app, 12);
    await atEverySize(app, async (size, width) => {
      await tilesAre(app, width < 768 ? 4 : 12);
      const { hint, upload, tileColumns } = await assertStock(app, `nothing tapped ${size}`);
      // The button at the right of the line; under it, as wide as its column, on the smallest phone and the narrow rail.
      const beside = upload.top < hint.bottom;
      assert.equal(beside, !["340", "768"].includes(size), `${size}: ${JSON.stringify({ hint, upload })}`);
      assert.equal(upload.height, 48, size);
      if (width >= 768 && beside) assert.ok(upload.width >= 160 && upload.width <= 240, `${size}: ${upload.width}px`);
      assert.equal(tileColumns, size === "768" ? 1 : ["1280-folded", "1440"].includes(size) ? 3 : 2, size);
      await picture(app, `stock-0-lines-${size}`);
    }, ALL_SIZES);

    await tap(app, "Air freshener");
    await tap(app, "Bread");
    await linesAre(app, 2);
    await typeInto(app, '[aria-label="Quantity of Bread"], [data-stock-line="Bread"] input', "40");
    await typeInto(app, '[data-stock-line="Bread"] [data-line-cost] input', "3.20");
    await waitFor(() => app.evaluate(`document.querySelector('[data-stock-line="Bread"] [data-before-after]').textContent.trim() === "1 → 41"`), "1 → 41");
    await atEverySize(app, async (size) => {
      await linesAre(app, 2);
      await assertStock(app, `2 lines ${size}`, { lines: 2 });
      await picture(app, `stock-2-lines-${size}`);
    }, ALL_SIZES);

    for (const name of await app.evaluate(`${TILES}.map((tile) => tile.dataset.itemTile)`)) if (!["Air freshener", "Bread"].includes(name)) await tap(app, name);
    await linesAre(app, 12);
    await atEverySize(app, async (size, width) => {
      await linesAre(app, 12);
      await assertStock(app, `12 lines ${size}`, { lines: 12 });
      await picture(app, `stock-12-lines-${size}`);
      if (width < 768) {
        await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 1e6, true)`);
        await sleep(50);
        const end = await app.evaluate(PARTS);
        inView(end.date, end, `${size}: Arrived on at the end of the page`);
        assert.ok(end.date.bottom <= end.save.top, size);
        await picture(app, `stock-12-lines-${size}-end`);
        await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
      }
    }, ALL_SIZES);
  });
});

test("rail and wide: a date chosen before the first item stays for the delivery, and is no change on its own", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: { shop: stockShop() }, eachLoad: "window.__db = db;" }, async (app) => {
    const day = daysAgo(3);
    const shown = () => app.evaluate(`document.querySelector(${JSON.stringify(DAY)}).value`);
    for (const [width, height] of [[768, 1024], [1280, 800]]) {
      await app.open("shop", width, height);
      await openStockArrived(app);
      assert.equal(await shown(), typedDay(daysAgo(0)), `${width}: today at first`);
      await setDay(app, day);
      await waitFor(async () => (await shown()) === typedDay(day), "the chosen day");
      await linesAre(app, 0);
      await app.click("^Back$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-stock-panel]")`), "Back without a question");
      assert.equal(await app.evaluate(`document.querySelectorAll("[role=alertdialog], [role=dialog]").length`), 0, `${width}: no question`);

      await openStockArrived(app);
      await setDay(app, day);
      await waitFor(async () => (await shown()) === typedDay(day), "the chosen day");
      await tap(app, "Bread");
      await linesAre(app, 1);
      assert.equal(await shown(), typedDay(day), `${width}: the day stays with the first item`);
      await app.click("^Save · 1 item$");
      const came = () => app.evaluate(`window.__db.stockEvents.toArray().then((all) => all.filter(({ kind }) => kind === "in").map(({ arrivedAt }) => arrivedAt))`);
      await waitFor(async () => (await came()).length === 1, "the saved delivery");
      assert.deepEqual(await came(), [day.getTime()], `${width}: saved with that day`);
    }
  });
});

test("Stock arrived at every size: 300 counted items, and no counted item", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { many: stockShop({ more: 287 }), none: stockShop({ counted: false }) } }, async (app) => {
    await app.open("many", 1280, 800);
    await openStockArrived(app);
    await atEverySize(app, async (size, width) => {
      const first = width < 768 ? 4 : 12;
      await tilesAre(app, first);
      for (const count of [first + 8, first + 16]) {
        await app.evaluate(`document.querySelector("[data-sell-tiles-toggle]").click()`);
        await tilesAre(app, count);
      }
      await assertStock(app, `300 items ${size}`);
      await picture(app, `stock-300-items-${size}`);
      // The foot stands still while the tiles scroll, and Find item stays over them.
      if (width >= 768) {
        const before = await app.evaluate(PARTS);
        const after = await app.evaluate(`(() => { document.querySelector("[data-page-area]").scrollTop = 200; return ${PARTS}; })()`);
        assert.ok(Math.abs(before.foot.top - after.foot.top) < 1, `${size}: the foot`);
        inView(after.find, after, `${size}: Find item`);
        await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
      }
      await app.evaluate(`document.querySelector("[data-sell-tiles-less]").click()`);
      await tilesAre(app, first);
    }, ALL_SIZES);

    await app.open("none", 1280, 800);
    await openStockArrived(app);
    await atEverySize(app, async (size) => {
      const { upload } = await assertStock(app, `no counted item ${size}`);
      assert.equal(upload, null, `${size}: no Upload stock`);
      await picture(app, `stock-no-counted-${size}`);
    }, ALL_SIZES);
  });
});
