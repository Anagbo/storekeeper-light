import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, csv, EVERY_KIND, openUpload, picture, refusal, shopItems, step, text, tileCounts, uploadFolder } from "./helpers/uploadScreen.js";
import { assertFits, atEverySize, isTable, LAYOUT } from "./helpers/uploadSizes.js";

// rules_global.screen_sizes for Upload items (95), in a real browser: at every size nothing runs over, no words are cut,
// the columns are in line, the two buttons stay in view while the list scrolls, the four tiles are in one row and no
// button has its words on two lines. The size changes with the screen open, so it also shows that a turned phone keeps
// the file and the ticks.
// With $env:UPLOAD_PICTURES = "1" each state is also kept as a picture in agent-handoff/pictures/upload3.

async function assertCheck(app, where) {
  const top = await app.evaluate(LAYOUT);
  assertFits(top, where);
  assert.equal(top.tiles.length, 4, where);
  assert.equal(new Set(top.tiles.map(({ top: y }) => Math.round(y))).size, 1, `${where}: the four tiles are in one row`);
  assert.equal(new Set(top.tiles.map(({ height }) => Math.round(height))).size, 1, `${where}: the four tiles have one height`);
  for (const cells of top.columns) assert.deepEqual(cells, top.columns[0], `${where}: the columns are in line`);
  // At the start, in the middle and at the end of the list.
  for (const part of [0, 0.5, 1]) {
    const { pinned, bottomOfPage } = await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = (area.scrollHeight - area.clientHeight) * ${part}; return ${LAYOUT}; })()`);
    assert.equal(pinned.buttons.length, 2, where);
    for (const button of pinned.buttons) assert.ok(button.top >= 0 && button.bottom <= bottomOfPage + 0.5, `${where}: a button is out of view at ${part} of the list (${button.top} to ${button.bottom} of ${bottomOfPage})`);
  }
  await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
  return top;
}

test("Upload items at every size: choose, refused, check and saved", { skip: browser ? false : "no browser", timeout: 900_000 }, async () => {
  const files = uploadFolder();
  const all = files.file("items.csv", csv(EVERY_KIND));
  const one = files.file("one.csv", csv([["Kerosene", "5.00", "", "", "", ""]]));
  const excel = files.file("excel.csv", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0, 8, 0, 0, 0, 33, 0]));
  const fitsAtEverySize = (app, state) => atEverySize(app, async (size) => {
    assertFits(await app.evaluate(LAYOUT), `${state} ${size}`);
    await picture(app, `${state}-${size}`);
  });
  try {
    await withEdgeApp({ seeds: { shop: shopItems(7) } }, async (app) => {
      await app.open("shop", 340, 667);
      await openUpload(app);
      await fitsAtEverySize(app, "choose");

      await chooseFile(app, excel);
      assert.equal(await refusal(app), "This is not a CSV file. In Excel, choose Save as, then CSV");
      await fitsAtEverySize(app, "choose-refused");

      await chooseFile(app, all);
      await step(app, "check");
      await atEverySize(app, async (size, width) => {
        assert.deepEqual(await tileCounts(app), { all: "124", ready: "115", changed: "2", leftOut: "5" }, size);
        const { columns, pinned } = await assertCheck(app, `check ${size}`);
        assert.equal(columns[0].length, isTable(size) ? 6 : 2, `${size}: a table from 1280px, two lines below it`);
        if (width >= 768) for (const { width: w } of pinned.buttons) assert.ok(w <= 241, `${size}: a wide button is ${w}px`);
        await picture(app, `check-124-${size}`);
      });
      // Look again: the box, the words and the tag in one row, first under Ready.
      await atEverySize(app, async (size) => {
        await app.evaluate(`document.querySelector('[data-upload-tile="ready"]').click()`);
        await waitFor(() => app.evaluate(`document.querySelector("[data-upload-row]")?.dataset.uploadGroup === "lookAgain"`), "the Look again rows");
        assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-upload-tick]")].map((box) => box.getAttribute("aria-checked"))`), ["true", "true", "true", "false", "false"], size);
        await assertCheck(app, `check, ready ${size}`);
        await picture(app, `check-ready-${size}`);
      });
      const changed = async () => {
        await app.evaluate(`document.querySelector('[data-upload-tile="changed"]').click()`);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-tick-all]")`), "Tick all changes");
      };
      await changed();
      await app.evaluate(`document.querySelector("[data-upload-tick]").click()`);
      await atEverySize(app, async (size) => {
        await changed();
        assert.equal(await text(app, "[data-upload-save]"), "Save 114 items", `${size}: the tick is kept`);
        await assertCheck(app, `check, changed ${size}`);
        await picture(app, `check-changed-${size}`);
      });

      await app.click("^Save 114 items$");
      await step(app, "saved");
      await fitsAtEverySize(app, "saved-left-out");
      await app.click("^Done$");
      await openUpload(app);
      await chooseFile(app, one);
      await step(app, "check");
      await sleep(100);
      await atEverySize(app, async (size) => {
        await assertCheck(app, `one row ${size}`);
        await picture(app, `check-1-${size}`);
      });
      await app.click("^Save 1 item$");
      await step(app, "saved");
      await fitsAtEverySize(app, "saved-all");
    });
  } finally {
    rmSync(files.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
