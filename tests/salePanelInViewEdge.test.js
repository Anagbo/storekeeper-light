import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. rules_global.sell_tiles_four point 11, real Edge: on wide Sell the sale panel stays in view while a long
// item list is scrolled; taller than the window it scrolls on its own and Total and Done are reached; with one line it
// has no scrollbar of its own where the window has room for it; its customer dialog still covers the whole screen.
// SALE_PANEL_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SALE_PANEL_SHOTS_DIR;
const SEEDS = {
  long: `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  for (let n = 1; n <= 60; n += 1) await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 500 });`
};

// The panel, Total and Done as drawn, and whether each stands whole in the window and in the panel.
const LOOK = `(() => {
  const panel = document.querySelector("[data-sale-panel]");
  const total = panel.querySelector("[data-sale-total]");
  const done = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Done");
  const box = panel.getBoundingClientRect();
  const inView = (el) => { const r = el.getBoundingClientRect(); return r.top >= Math.max(0, box.top) - 0.5 && r.bottom <= Math.min(innerHeight, box.bottom) + 0.5; };
  const area = document.querySelector("[data-page-area]");
  return {
    top: box.top, bottom: box.bottom, height: box.height, innerHeight,
    inner: panel.scrollHeight - panel.clientHeight,
    totalInView: inView(total), doneInView: inView(done),
    atEnd: area.scrollHeight - area.clientHeight - area.scrollTop, scrolled: area.scrollTop,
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
// The item list scrolled to its end, the panel's own scroll at its top or its end.
async function toListEnd(app, panelEnd = false) {
  await app.evaluate(`(() => {
    const area = document.querySelector("[data-page-area]");
    area.scrollTop = area.scrollHeight;
    const panel = document.querySelector("[data-sale-panel]");
    panel.scrollTop = ${panelEnd} ? panel.scrollHeight : 0;
    return true;
  })()`);
  await frames(app);
  return app.evaluate(LOOK);
}
const lines = (app) => app.evaluate(`document.querySelectorAll("[data-count-badge]").length`);

for (const [width, height] of [[768, 1024], [960, 1440], [1280, 800], [1280, 600]]) {
  const at = `${width}x${height}`;
  // At 600px the window is shorter than the panel of even one line: there it scrolls on its own.
  const room = height >= 800;

  test(`${at}: the list scrolled to the end, the panel and Done are in view; 15 lines scroll inside the panel`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      await app.open("long", width, height);
      await app.toSell();
      await app.allItems();
      await app.click("^Item 001, ");
      await waitFor(async () => (await lines(app)) === 1, `${at}: one line`);
      await sleep(300);

      const one = await toListEnd(app);
      assert.ok(one.scrolled > 300 && one.atEnd <= 1, `${at}: control: the list is long and at its end (${one.scrolled}px)`);
      assert.ok(one.top >= 0 && one.bottom <= one.innerHeight + 0.5, `${at}: the panel stays in view (${one.top} to ${one.bottom} of ${one.innerHeight})`);
      assert.ok(one.sideways <= 0, `${at}: no sideways scroll`);
      if (room) {
        assert.ok(one.inner <= 0, `${at}: one line: no scrollbar in the panel (${one.inner}px over)`);
        assert.ok(one.totalInView && one.doneInView, `${at}: one line: Total and Done are in view`);
      } else {
        const end = await toListEnd(app, true);
        assert.ok(end.doneInView, `${at}: one line: Done is reached in the panel`);
      }
      await shot(app, `${at}-one-line`);

      for (let n = 2; n <= 15; n += 1) await app.click(`^Item ${String(n).padStart(3, "0")}, `);
      await waitFor(async () => (await lines(app)) === 15, `${at}: 15 lines`);
      await sleep(300);
      const top = await toListEnd(app);
      assert.ok(top.top >= 0 && top.bottom <= top.innerHeight + 0.5, `${at}: 15 lines: the panel is within the window (${top.top} to ${top.bottom})`);
      // Point 14 (29 Dec 2026): only the lines scroll, the panel itself in the low window alone.
      assert.equal(top.inner > 0, !room, `${at}: 15 lines: ${room ? "only the lines scroll" : "the panel scrolls on its own"}`);
      assert.ok(top.doneInView && (!room || top.totalInView), `${at}: 15 lines: Done${room ? " and Total are" : " is"} in view unscrolled`);
      await shot(app, `${at}-15-lines`);
      const end = await toListEnd(app, true);
      assert.ok(end.doneInView, `${at}: 15 lines: Done is reached`);
      await shot(app, `${at}-15-lines-end`);
      // Total stands above How is it paid: brought to the panel's top it is whole.
      await app.evaluate(`(() => { const panel = document.querySelector("[data-sale-panel]"); panel.scrollTop += panel.querySelector("[data-sale-total]").getBoundingClientRect().top - panel.getBoundingClientRect().top - 16; return true; })()`);
      await frames(app);
      assert.ok((await app.evaluate(LOOK)).totalInView, `${at}: 15 lines: Total is reached`);

      // The customer dialog, opened from inside the panel, lies over the tiles and the sidebar.
      await app.evaluate(`(document.querySelector("[data-sale-panel]").scrollTop = 0, document.querySelector("[data-customer-tile]").click(), true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-panel] [aria-modal]")`), `${at}: the customer dialog`);
      await sleep(400);
      const uncovered = await app.evaluate(`(() => {
        const cover = document.querySelector("[data-sale-panel] [aria-modal]").closest(".fixed");
        return [[8, 8], [8, innerHeight - 8], [innerWidth / 4, innerHeight / 2], [innerWidth - 8, 8], [innerWidth - 8, innerHeight - 8]]
          .filter(([x, y]) => !cover.contains(document.elementFromPoint(x, y))).map(([x, y]) => x + "," + y);
      })()`);
      assert.deepEqual(uncovered, [], `${at}: the dialog covers the whole screen`);
      await shot(app, `${at}-customer-dialog`);
    });
  });
}
