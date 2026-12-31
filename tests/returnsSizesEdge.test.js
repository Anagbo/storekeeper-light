import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { CASH, credit, LONG_CUSTOMER, openCashSale, openCreditSale, press, record, sees, shopWith } from "./helpers/edgeReturns.js";
import { ENV } from "./helpers/lookChecks.js";
import { assertFits, atEverySize, LAYOUT } from "./helpers/uploadSizes.js";

// Every screen of returns (2.5.0) at the sizes of rules_global.screen_sizes, with long names and 1, 6 and 40 lines:
// nothing runs over, no word is cut, the two choices stay side by side, wide buttons are 160 to 240px in one row at the
// right, and the main button with Money back stays in view.
// With $env:RETURN_PICTURES = "1" each is kept in agent-handoff/pictures/returns-2, and the sizes of one screen side by side.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const PICTURES = process.env.RETURN_PICTURES ? "agent-handoff/pictures/returns-2" : "";

// A receipt number, as a shop that is connected gives.
const NUMBERED = `await db.transactions.toCollection().modify((record) => { if (record.items_json && record.items_json !== "[]") record.receipt_no = "K7M2-A-0042"; });`;

const SEEDS = {
  ...Object.fromEntries([1, 6, 40].flatMap((lines) => [
    [`cash${lines}`, `${shopWith(lines, 3)} ${CASH} ${NUMBERED}`],
    [`credit${lines}`, `${shopWith(lines, 3)} ${credit(LONG_CUSTOMER)} ${NUMBERED}`]
  ])),
  notSent: `${shopWith(1)}
    await (await import("./src/db/appDb.js")).appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
    const at = new Date(2026, 11, 31, 9, 5).getTime();
    await db.transactions.bulkAdd([
      { id: "ret-1", type: "return", saleId: "s", amountPesewas: 9000, offDebtPesewas: 0, paidBackPesewas: 9000, createdAt: at, refused: true },
      { id: "und-1", type: "return_undo", returnId: "ret-1", saleId: "s", createdAt: at + 60000, refused: true }
    ]);
    await db.syncRejected.bulkAdd(["ret-1", "und-1"].map((recordId, index) => ({ recordId, table: "transactions", reason: "invalid", at: at + index })));`
};

const BUTTONS = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { words: el.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
  const shown = (selector) => [...document.querySelectorAll("main " + selector)].filter((el) => el.getClientRects().length).map(box);
  const page = document.querySelector("[data-page-area]").getBoundingClientRect();
  return { page: { top: page.top, bottom: page.bottom }, foot: shown("[data-action-bar] button"), kept: shown("[data-return-next], [data-return-record], [data-return-done], [data-money-back]"), choices: shown("[data-return-choice]") };
})()`;

const CHOICES = ["Back on the shelf", "Damaged", "Cash", "MoMo"];
const TIGHT_CHOICES = `[...document.querySelectorAll("[data-return-choice]")].filter((el) => {
  const text = [...el.childNodes].find((node) => node.nodeType === 3);
  const range = document.createRange();
  range.selectNodeContents(text);
  const inner = range.getBoundingClientRect(), outer = el.getBoundingClientRect();
  return inner.left < outer.left + 4 || inner.right > outer.right - 4;
}).map((el) => el.textContent.trim())`;

// A word on two lines (“Dam / aged”), or a × with its number on the next line. A word may break at its own hyphen.
const SPLIT_WORDS = `(() => {
  const found = [];
  const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of node.textContent.matchAll(/×\\s\\S+|[^\\s-]+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) found.push(word[0]);
    }
  }
  return found;
})()`;

async function checked(app, screen, sheet, { foot = true } = {}) {
  await atEverySize(app, async (size, width) => {
    const where = `${screen} ${size}`;
    await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
    const layout = await app.evaluate(LAYOUT);
    // On the smallest phone the half of the card is too narrow for it: two lines, as in the approved picture.
    if (size === "340") layout.twoLines = layout.twoLines.filter((words) => words !== "Back on the shelf");
    // The tick of a chosen chip is in its corner on purpose (CHIP_TICK): of a choice only the words are measured.
    layout.full = [...layout.full.filter((words) => !CHOICES.includes(words)), ...await app.evaluate(TIGHT_CHOICES)];
    assertFits(layout, where);
    // The lines of 30 are drawn as before returns (Strips.jsx): not measured here.
    if (!screen.startsWith("sale-")) assert.deepEqual(await app.evaluate(SPLIT_WORDS), [], `${where}: words split over two lines`);
    const { choices, foot: row } = await app.evaluate(BUTTONS);
    for (let i = 0; i < choices.length; i += 2) assert.equal(Math.round(choices[i].top), Math.round(choices[i + 1].top), `${where}: two choices side by side`);
    if (foot && width >= 768) {
      assert.ok(row.length > 0, `${where}: a row of buttons`);
      assert.equal(new Set(row.map(({ top }) => Math.round(top))).size, 1, `${where}: in one row ${JSON.stringify(row)}`);
      for (const button of row) assert.ok(button.width >= 159.5 && button.width <= 240.5, `${where}: ${button.words} is ${button.width}px`);
    }
    // At both ends of the page.
    for (const at of [1e6, 0]) {
      const { kept, page } = await app.evaluate(`(() => { document.querySelector("[data-page-area]").scrollTop = ${at}; return ${BUTTONS}; })()`);
      for (const part of kept) assert.ok(part.top >= page.top - 0.5 && part.bottom <= page.bottom + 0.5, `${where}: ${part.words} is out of view (${part.top} to ${part.bottom} of ${page.bottom})`);
    }
    if (!PICTURES) return;
    await sleep(200);
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    mkdirSync(PICTURES, { recursive: true });
    writeFileSync(`${PICTURES}/${screen}-${size}.png`, Buffer.from(data, "base64"));
    sheet.push([screen, size, data]);
  });
  await app.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await waitFor(() => app.evaluate(`document.querySelector(".pos-app").dataset.layout === "phone"`), "the phone again");
}

// The sizes of each screen side by side, one picture a screen, drawn by the same browser.
async function sheets(app, all) {
  for (const screen of new Set(all.map(([name]) => name))) {
    const row = all.filter(([name]) => name === screen);
    await app.send("Page.navigate", { url: "about:blank" });
    await sleep(200);
    await app.send("Emulation.setDeviceMetricsOverride", { width: 3760, height: 540, deviceScaleFactor: 1, mobile: false });
    await app.evaluate(`(document.body.style.cssText = "margin:0;display:flex;gap:12px;background:#777;font:16px sans-serif;color:#fff", true)`);
    for (const [, size, data] of row) {
      await app.evaluate(`new Promise((resolve) => { const box = document.createElement("div"); box.textContent = ${JSON.stringify(size)}; const image = new Image(); image.style.cssText = "display:block;height:500px"; image.onload = () => resolve(true); image.src = "data:image/png;base64,${data}"; box.append(image); document.body.append(box); })`);
    }
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${PICTURES}/sheet-${screen}.png`, Buffer.from(data, "base64"));
  }
}

for (const lines of [1, 6, 40]) {
  test(`${lines} lines with long names: the sale, the credit view and the three screens at every size`, { skip, timeout: 240_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      const sheet = [];
      await app.open(`cash${lines}`, 412, 915);
      await openCashSale(app);
      await sees(app, "[data-return-items]");
      await checked(app, `sale-${lines}`, sheet);

      await app.open(`credit${lines}`, 412, 915);
      await openCreditSale(app);
      await sees(app, "[data-return-items]");
      await checked(app, `credit-${lines}`, sheet);
      await press(app, "[data-return-items]");
      await sees(app, "[data-return-line]");
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-return-line]").length`), Math.min(lines, 5), "never everything at once");
      // One of every line, those behind Show more too.
      await waitFor(() => app.evaluate(`(() => { const more = document.querySelector("[data-show-more]"); if (!more) return true; more.click(); return false; })()`), "every line");
      for (let i = 0; i < lines; i += 1) await press(app, "[data-return-more]", i);
      await checked(app, `items-${lines}`, sheet);
      await press(app, "[data-return-next]");
      await sees(app, "[data-return-record]");
      await press(app, '[data-return-choice="damaged"]');
      await checked(app, `where-${lines}`, sheet);
      await record(app);
      await sees(app, "[data-return-undo]");
      await checked(app, `recorded-${lines}`, sheet);
      await sheets(app, sheet);
    });
  });
}

test("Preferences with the two rows of returns, and Not sent with a return, at every size", { skip, timeout: 240_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const sheet = [];
    await app.open("notSent", 412, 915);
    await app.menuRow("Settings");
    await sees(app, "[data-returns-days-row]");
    const overflow = async (screen) => {
      await atEverySize(app, async (size) => {
        await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-returns-days-row]"); row?.scrollIntoView({ block: "center" }); return !!row; })()`), "the row");
        const layout = await app.evaluate(LAYOUT);
        assert.ok(layout.pageWide <= layout.innerWidth && layout.areaOver <= 0, `${screen} ${size}: runs over`);
        assert.deepEqual(layout.cut, [], `${screen} ${size}: words that are cut`);
        if (!PICTURES) return;
        await sleep(200);
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        mkdirSync(PICTURES, { recursive: true });
        writeFileSync(`${PICTURES}/${screen}-${size}.png`, Buffer.from(data, "base64"));
        sheet.push([screen, size, data]);
      });
    };
    await overflow("preferences");

    await app.open("notSent", 412, 915);
    await press(app, '[data-sync-chip="notSent"]');
    await sees(app, "[data-not-sent-card]");
    const words = await app.evaluate(`document.querySelector("main").innerText`);
    assert.match(words, /Items returned/);
    assert.match(words, /Return undone/);
    await checked(app, "not-sent", sheet, { foot: false });
    await sheets(app, sheet);
  });
});
