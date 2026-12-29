import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. rules_global.sell_tiles_four point 12, real Edge, 40 items scrolled to the end: on a phone 700px high or
// more Items/Amount, Customer and Find item stay under the shop bar, on a shorter one (and with the keyboard up) Find
// item alone; on wide the switch and Find item. No tile shows through, a tile with the keyboard's focus is never
// under them, and the sheets still cover them. Prints the rows of tiles left in view at each size.
// SELL_TOP_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SELL_TOP_SHOTS_DIR;
const SEEDS = {
  forty: `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  for (let n = 1; n <= 40; n += 1) await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 500 });`
};

// Where the page's scroll area, the three rows and the bar are; what is stuck; the whole tile rows left in view.
const LOOK = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  const area = document.querySelector("[data-page-area]");
  const stuck = [...document.querySelectorAll("[data-sell-stuck]")].filter((el) => getComputedStyle(el).position === "sticky");
  const covered = [];
  for (const row of stuck) {
    const r = row.getBoundingClientRect();
    for (let x = r.left + 2; x < r.right; x += 20) for (let y = Math.max(r.top, 0) + 1; y < r.bottom; y += 8) if (!row.contains(document.elementFromPoint(x, y))) covered.push(Math.round(x) + "," + Math.round(y));
  }
  const bar = document.querySelector("[data-next-bar], [data-sell-bar]");
  const under = stuck.length ? Math.max(...stuck.map((el) => el.getBoundingClientRect().bottom)) : area.getBoundingClientRect().top;
  const limit = bar ? bar.getBoundingClientRect().top : innerHeight;
  const tiles = [...document.querySelectorAll("[data-item-tile]")].map((el) => el.getBoundingClientRect()).filter((r) => r.top >= under - 0.5 && r.bottom <= limit + 0.5);
  const tick = document.querySelector("main [role=radiogroup] [data-chip-tick]");
  return {
    areaTop: area.getBoundingClientRect().top, atEnd: area.scrollHeight - area.clientHeight - area.scrollTop, scrolled: area.scrollTop,
    mode: box(document.querySelector("main [role=radiogroup]")), customer: box(document.querySelector("[data-customer-tile]")), find: box(document.querySelector("main input").closest("label")),
    tick: box(tick), stuck: stuck.map(box), covered: covered.slice(0, 5), under, limit,
    rows: new Set(tiles.map((r) => Math.round(r.top))).size, columns: tiles.filter((r) => Math.round(r.top) === Math.round(tiles[0].top)).length,
    sideways: document.documentElement.scrollWidth - innerWidth
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}
const frames = (app) => app.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
async function scrollTo(app, to) {
  await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = ${to === "end" ? "area.scrollHeight" : to}; return true; })()`);
  await frames(app);
  return app.evaluate(LOOK);
}
async function shiftTab(app) {
  for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
  await frames(app);
}
// The sheet or dialog that is open lies over the whole screen: the corners, the rows' place and the bottom bar's.
const UNCOVERED = `(() => {
  const modal = document.querySelector("[aria-modal]");
  const cover = modal.closest(".fixed");
  return [[8, 8], [innerWidth / 2, 70], [8, innerHeight - 8], [innerWidth - 8, innerHeight - 8]]
    .filter(([x, y]) => !cover.contains(document.elementFromPoint(x, y))).map(([x, y]) => x + "," + y);
})()`;

const seen = [];
for (const [width, height] of [[340, 640], [360, 800], [412, 915], [768, 1024], [1280, 800]]) {
  const at = `${width}x${height}`;
  const phone = width < 768;
  const short = phone && height < 700;

  test(`${at}: the list at its end, the top rows stay and no tile shows through or takes the focus under them`, { skip, timeout: 600_000 }, async (t) => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      await app.open("forty", width, height);
      await app.toSell();
      await app.allItems();
      await app.click("^Item 001, ");
      await sleep(400);

      const start = await scrollTo(app, 0);
      const look = await scrollTo(app, "end");
      assert.ok(look.scrolled > 200 && look.atEnd <= 1, `${at}: control: a long list, at its end (${look.scrolled}px)`);
      assert.ok(look.sideways <= 0, `${at}: no sideways scroll`);
      assert.equal(look.stuck.length, 1, `${at}: one block stays`);
      assert.ok(Math.abs(look.stuck[0].top - look.areaTop) < 1, `${at}: no gap above it (${look.stuck[0].top}, the area starts at ${look.areaTop})`);
      assert.deepEqual(look.covered, [], `${at}: nothing shows through`);
      const inView = (box) => box.top >= look.areaTop - 0.5 && box.bottom <= look.stuck[0].bottom + 0.5;
      assert.ok(inView(look.find), `${at}: Find item stays`);
      if (short) {
        assert.ok(look.mode.bottom <= look.areaTop + 0.5 && look.customer.bottom <= look.areaTop + 0.5, `${at}: a short screen: the switch and the customer scroll away`);
      } else {
        assert.ok(inView(look.mode), `${at}: Items and Amount stay`);
        assert.ok(look.tick.top >= look.areaTop, `${at}: the tick is not cut off (${look.tick.top})`);
        if (phone) assert.ok(inView(look.customer), `${at}: Customer stays`);
        assert.ok(Math.abs(start.mode.left - look.mode.left) < 0.5 && Math.abs((start.find.right - start.find.left) - (look.find.right - look.find.left)) < 0.5, `${at}: the rows keep their width`);
      }
      assert.ok(look.rows >= 2, `${at}: rows of tiles in view (${look.rows})`);
      seen.push(`${at}: ${look.rows} rows of ${look.columns}`);
      t.diagnostic(`${at}: ${look.rows} whole rows of ${look.columns} tiles in view, ${Math.round(look.stuck[0].height)}px stays at the top`);
      await shot(app, at);

      // The keyboard, backwards from the last tile: no focused tile is under what stays.
      await app.evaluate(`([...document.querySelectorAll("[data-item-tile]")].at(-1).focus({ preventScroll: true }), true)`);
      let checked = 0;
      for (let step = 0; step < 45; step += 1) {
        await shiftTab(app);
        const focused = await app.evaluate(`(() => {
          const el = document.activeElement;
          if (!el?.matches("[data-item-tile], [data-tile-less]")) return null;
          const under = Math.max(...[...document.querySelectorAll("[data-sell-stuck]")].filter((row) => getComputedStyle(row).position === "sticky").map((row) => row.getBoundingClientRect().bottom));
          return { name: el.getAttribute("aria-label"), top: el.getBoundingClientRect().top, under };
        })()`);
        if (!focused) break;
        checked += 1;
        assert.ok(focused.top >= focused.under - 0.5, `${at}: ${focused.name} is under the rows (${focused.top}, they end at ${focused.under})`);
      }
      assert.ok(checked >= 30, `${at}: control: the focus went up the list (${checked} tiles)`);

      // The sheet of the sale lines dims the rows as it dims the tiles.
      if (phone) {
        await scrollTo(app, "end");
        await app.evaluate(`(document.querySelector("[data-sale-summary]").click(), true)`);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-sheet]")`), `${at}: the sale sheet`);
        await sleep(300);
        const dimmed = await app.evaluate(`(() => { const r = document.querySelector("main input").closest("label").getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("[data-sale-sheet-dim], [data-sale-sheet]") !== null; })()`);
        assert.ok(dimmed, `${at}: the rows are dimmed with the sale sheet open`);
        await app.click("^Close$");
        await waitFor(() => app.evaluate(`!document.querySelector("[data-sale-sheet]")`), `${at}: the sheet closed`);
      }

      // The customer's sheet (dialog on wide) is over everything.
      await scrollTo(app, short || !phone ? 0 : "end");
      await app.evaluate(`(document.querySelector("[data-customer-tile]").click(), true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[aria-modal]")`), `${at}: the customer sheet`);
      await sleep(500);
      assert.deepEqual(await app.evaluate(UNCOVERED), [], `${at}: the customer sheet covers the screen`);
      await shot(app, `${at}-customer`);

      // The keyboard up (Find item focused) on a tall phone: Find item alone stays.
      if (phone && !short) {
        await app.open("forty", width, height);
        await app.toSell();
        await app.allItems();
        await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await app.evaluate(`(document.querySelector("main input").focus({ preventScroll: true }), true)`);
        await sleep(300);
        const typing = await scrollTo(app, "end");
        assert.equal(typing.stuck.length, 1, `${at}: typing: one block stays`);
        assert.ok(Math.abs(typing.find.top - typing.areaTop - 8) < 1.5, `${at}: typing: Find item at the top (${typing.find.top}, ${typing.areaTop})`);
        assert.ok(typing.customer.bottom <= typing.areaTop + 0.5, `${at}: typing: the customer scrolls away`);
        assert.deepEqual(typing.covered, [], `${at}: typing: nothing shows through`);
      }
    });
  });
}
