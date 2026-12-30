import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, picture, step, text, uploadFolder } from "./helpers/uploadScreen.js";
import { assertFits, atEverySize, LAYOUT } from "./helpers/uploadSizes.js";
import { openUploadStock, stockCsv, stockShop } from "./helpers/uploadStock.js";

// rules_global.screen_sizes for Undo this upload (rules_global.upload_undo), in a real browser: the card on CHOOSE, the
// button on SAVED, the question with one line and with two, the line that nothing can go back, and after the undo. The size
// changes with the screen open, and an open question stays. With $env:UPLOAD_PICTURES = "1" each state is kept as a
// picture in agent-handoff/pictures/upload5.

const EACH_LOAD = `
  window.__count = async (name, count) => {
    const { recordStockCount } = await import("./src/db/stock.js");
    const { id } = (await db.products.toArray()).find((one) => one.name === name);
    await recordStockCount({ productId: id, countedQuantityMilli: count * 1000 });
    return true;
  };`;

const PARTS = `(() => {
  const box = (el) => { if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cut: el.scrollWidth > el.clientWidth + 1 }; };
  const find = (selector) => box(document.querySelector(selector));
  const named = (words) => box([...document.querySelectorAll("main button")].find((el) => el.textContent.trim() === words));
  const pair = [...document.querySelectorAll("[data-question-pair] button")];
  return {
    width: innerWidth, height: innerHeight, over: document.documentElement.scrollWidth - innerWidth,
    card: find("[data-upload-last]"), first: find("[data-upload-choose]"), words: find("[data-upload-last] p"), undo: find("[data-upload-undo]"), done: named("Done"),
    question: pair.map((el) => ({ says: el.textContent.trim(), look: el.dataset.look ?? "", ...box(el) })),
    lines: [...document.querySelectorAll("[data-undo-count]")].map((el) => ({ says: el.textContent, size: getComputedStyle(el).fontSize, ...box(el) }))
  };
})()`;

test("Undo this upload at every size: the card, SAVED, the question, and after it", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  const files = uploadFolder();
  const three = files.file("three.csv", stockCsv([["Milo tin", "24", "18.50", ""], ["Rice", "5", "", ""], ["Bread", "10", "", ""]]));
  const one = files.file("one.csv", stockCsv([["Milo tin", "6", "", ""]]));
  const save = async (app, path) => {
    await chooseFile(app, path);
    await step(app, "check");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-save]:not(:disabled)")`), "Save");
    await app.evaluate(`(document.querySelector("[data-upload-save]").click(), true)`);
    await step(app, "saved");
  };
  const undoShown = (app) => waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-undo]:not(:disabled)")`), "Undo this upload");
  const press = (app) => app.evaluate(`(document.querySelector("[data-upload-undo]").click(), true)`);
  const yes = (app) => app.evaluate(`(document.querySelector("[data-question-pair] button:last-child").click(), true)`);
  const undone = (app) => waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-undone]") && !document.querySelector("[data-question-pair]")`), "Upload undone");

  const everySize = (app, state, check, ready = async () => {}) => atEverySize(app, async (size, width) => {
    await ready();
    assertFits(await app.evaluate(LAYOUT), `${state} ${size}`);
    check(await app.evaluate(PARTS), size, width);
    await picture(app, `${state}-${size}`);
    // The low phone: what is under the fold comes into view whole, above the bottom bar.
    const end = await app.evaluate(`(() => {
      const area = document.querySelector("[data-page-area]");
      if (innerWidth >= 768 || area.scrollHeight <= area.clientHeight) return null;
      area.scrollTop = 1e6;
      const last = document.querySelector("[data-upload-last]") ?? document.querySelector("[data-upload-undo]");
      return { last: last?.getBoundingClientRect().bottom ?? 0, area: area.getBoundingClientRect().bottom };
    })()`);
    if (!end) return;
    assert.ok(end.last <= end.area + 0.5, `${state} ${size}: in view at the end of the page ${JSON.stringify(end)}`);
    await picture(app, `${state}-${size}-end`);
    await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
  });
  const question = async (app, state, says) => {
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-undo-count]")`), "the question");
    await atEverySize(app, async (size, width) => {
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-undo-count]")`), `the question stays open at ${size}`);
      const { over, height, width: screen, question: [cancel, undo], lines } = await app.evaluate(PARTS);
      assert.ok(over <= 0, `${size}: the page runs over by ${over}px`);
      assert.deepEqual([cancel.says, undo.says, cancel.look], ["Cancel", "Undo this upload", "leave"], size);
      assert.deepEqual(lines.map((line) => line.says), says, size);
      for (const part of [cancel, undo, ...lines]) assert.ok(part.left >= 0 && part.right <= screen && part.top >= 0 && part.bottom <= height && !part.cut, `${size}: ${JSON.stringify(part)}`);
      for (const line of lines) assert.equal(line.size, "17px", size);
      for (const button of [cancel, undo]) assert.ok(button.height >= 47.5, size);
      // Undo this upload under Cancel on the phone, at its right on rail and wide.
      if (width < 768) assert.ok(undo.top >= cancel.bottom && undo.left === cancel.left, size);
      else assert.ok(undo.left >= cancel.right && Math.abs(undo.top - cancel.top) < 1, size);
      await picture(app, `${state}-${size}`);
    });
  };

  try {
    await withEdgeApp({ seeds: { shop: stockShop() }, eachLoad: EACH_LOAD }, async (app) => {
      await app.open("shop", 1280, 800);
      await openUploadStock(app);
      await save(app, three);
      await everySize(app, "undo-saved", ({ undo, done }, size, width) => {
        if (width < 768) assert.ok(undo.top >= done.bottom && undo.width === done.width, `${size}: under Done, as wide`);
        else assert.ok(undo.left >= done.right && undo.width >= 160 && undo.width <= 241 && Math.abs(undo.top - done.top) < 1 && Math.abs(undo.height - done.height) < 1, `${size}: beside Done ${JSON.stringify([undo, done])}`);
      }, () => undoShown(app));

      await app.click("^Done$");
      await openUploadStock(app);
      await everySize(app, "undo-choose", ({ card, first, words, undo }, size, width) => {
        assert.deepEqual([card.left, card.right], [first.left, first.right], `${size}: as wide as the card over it`);
        assert.ok(card.top >= first.bottom, size);
        if (width < 768) assert.ok(undo.top >= words.bottom, `${size}: under the words`);
        else assert.ok(undo.left >= words.right && undo.width <= 241, `${size}: at the right of the words ${JSON.stringify([undo, words])}`);
      }, () => undoShown(app));

      await press(app);
      await question(app, "undo-question-one", ["3 items go back to how they were."]);
      await app.click("^Cancel$");
      await app.evaluate(`window.__count("Bread", 11)`);
      await undoShown(app);
      await press(app);
      await question(app, "undo-question-two", ["2 items go back to how they were.", "1 item stays as it is: sold, counted or changed since."]);
      await yes(app);
      await undone(app);
      await everySize(app, "undo-choose-after", ({ card }, size) => assert.equal(card, null, size));

      await save(app, one);
      await undoShown(app);
      await press(app);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-undo-count]")`), "the question");
      await yes(app);
      await undone(app);
      assert.equal(await text(app, "[data-upload-saved] h2"), "Upload undone");
      await everySize(app, "undo-saved-after", ({ undo, done }, size) => assert.deepEqual([undo, done !== null], [null, true], size));

      await app.click("^Done$");
      await openUploadStock(app);
      await save(app, one);
      await app.evaluate(`window.__count("Milo tin", 40)`);
      await undoShown(app);
      await press(app);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-problem]")`), "the line");
      assertFits(await app.evaluate(LAYOUT), "nothing can go back");
      await picture(app, "undo-cannot");
    });
  } finally {
    rmSync(files.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
