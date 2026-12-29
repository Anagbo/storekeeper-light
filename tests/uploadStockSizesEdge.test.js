import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, picture, step, text, tileCounts, uploadFolder } from "./helpers/uploadScreen.js";
import { assertCheck, assertFits, atEverySize, isTable, LAYOUT, SIZES } from "./helpers/uploadSizes.js";
import { EVERY_STOCK_KIND, openUploadStock, stockCsv, stockShop } from "./helpers/uploadStock.js";

// rules_global.screen_sizes for Upload stock (96), in a real browser, as uploadItemsSizesEdge for Upload items: choose,
// check with 64 rows of every kind and with one, the question of a file that was saved before, and saved with 0, 3 and 40
// rows left out. The size changes with the screen open. With $env:UPLOAD_PICTURES = "1" each state is kept as a picture in
// agent-handoff/pictures/upload4.
const CHECK_SIZES = [...SIZES, ["1280x600", 1280, 600]];
const GOOD = [["Milo tin", "10", "", ""], ["Rice", "5", "", ""]];
const saveSays = (app, words) => waitFor(async () => (await text(app, "[data-upload-save]")) === words, words);

const QUESTION = `(() => {
  const pair = document.querySelector("[data-question-pair]");
  const buttons = [...pair.querySelectorAll("button")];
  return {
    width: innerWidth, height: innerHeight, over: document.documentElement.scrollWidth - innerWidth,
    buttons: buttons.map((el) => { const r = el.getBoundingClientRect(); return { words: el.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, cut: el.scrollWidth > el.clientWidth + 1 }; })
  };
})()`;

test("Upload stock at every size: choose, check, the same file again, and saved", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  const files = uploadFolder();
  const all = files.file("stock.csv", stockCsv(EVERY_STOCK_KIND));
  const one = files.file("one.csv", stockCsv([["Milo tin", "24", "18.50", ""]]));
  const three = files.file("three.csv", stockCsv([["Mlik (tin)", "24", "7.20", ""], ["AT airtime", "50", "", ""], ["Kerosene in the big yellow gallon that we fill again", "2", "", ""], ...GOOD]));
  const forty = files.file("forty.csv", stockCsv([...Array.from({ length: 40 }, (_, index) => [`Not in this shop ${index + 1}`, "5", "", ""]), ...GOOD]));
  const fitsAtEverySize = (app, state, check = () => {}) => atEverySize(app, async (size) => {
    assertFits(await app.evaluate(LAYOUT), `${state} ${size}`);
    await check(size);
    await picture(app, `${state}-${size}`);
  });
  const savedWith = async (app, leftOut, more) => {
    await step(app, "saved");
    await fitsAtEverySize(app, `upload-saved-${leftOut}`, async (size) => {
      const names = await text(app, "[data-left-out-names]");
      if (!leftOut) assert.equal(names, null, size);
      else assert.equal(names.endsWith(`and ${more} more`), more > 0, `${size}: ${names}`);
      if (leftOut) assert.ok(await app.evaluate(`document.querySelector("[data-left-out-names]").getBoundingClientRect().height < 60`), `${size}: the names are on two lines at most`);
    });
    await app.click("^Done$");
  };
  try {
    await withEdgeApp({ seeds: { shop: stockShop({ more: 60 }) } }, async (app) => {
      await app.open("shop", 1280, 800);
      await openUploadStock(app);
      await fitsAtEverySize(app, "upload-choose");

      await chooseFile(app, all);
      await saveSays(app, "Save 58 items");
      await atEverySize(app, async (size, width) => {
        assert.deepEqual(await tileCounts(app), { all: "64", ready: "58", changed: "2", leftOut: "4" }, size);
        const { columns, pinned } = await assertCheck(app, `check ${size}`);
        assert.equal(columns[0].length, isTable(size) ? 6 : 2, `${size}: a table from 1280px`);
        if (width >= 768) for (const { width: w } of pinned.buttons) assert.ok(w <= 241, `${size}: a wide button is ${w}px`);
        await picture(app, `upload-check-64-${size}`);
      }, CHECK_SIZES);
      await atEverySize(app, async (size) => {
        await app.evaluate(`document.querySelector('[data-upload-tile="ready"]').click()`);
        await waitFor(() => app.evaluate(`document.querySelector("[data-upload-row]")?.dataset.uploadGroup === "lookAgain"`), "the Look again rows");
        await assertCheck(app, `check, ready ${size}`);
        await picture(app, `upload-check-ready-${size}`);
      }, CHECK_SIZES);

      await chooseFile(app, one);
      await saveSays(app, "Save 1 item");
      await atEverySize(app, async (size) => {
        await assertCheck(app, `one row ${size}`);
        await picture(app, `upload-check-1-${size}`);
      }, CHECK_SIZES);
      await app.click("^Save 1 item$");
      await savedWith(app, 0);

      await openUploadStock(app);
      await chooseFile(app, one);
      await saveSays(app, "Save 1 item");
      await app.click("^Save 1 item$");
      const asked = () => waitFor(() => app.evaluate(`!!document.querySelector("[data-question-pair]")`), "the question");
      await asked();
      await atEverySize(app, async (size) => {
        await asked();
        const { width, height, over, buttons } = await app.evaluate(QUESTION);
        assert.ok(over <= 0, `${size}: the page runs over by ${over}px`);
        assert.equal(buttons.length, 2, size);
        for (const button of buttons) {
          assert.ok(button.left >= 0 && button.right <= width && button.top >= 0 && button.bottom <= height, `${size}: in view ${JSON.stringify(button)}`);
          assert.ok(button.height >= 47.5 && !button.cut, `${size}: ${JSON.stringify(button)}`);
        }
        await picture(app, `upload-same-file-${size}`);
      });
      await app.click("^Cancel$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-question-pair]")`), "no question");

      await chooseFile(app, three);
      await saveSays(app, "Save 2 items");
      await app.click("^Save 2 items$");
      await savedWith(app, 3, 0);
      await openUploadStock(app);
      await chooseFile(app, forty);
      await saveSays(app, "Save 2 items");
      await app.click("^Save 2 items$");
      await savedWith(app, 40, 37);
    });
  } finally {
    rmSync(files.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
