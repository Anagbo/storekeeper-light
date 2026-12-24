import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { checkBar, readSell } from "./helpers/sellBar.js";

// rules_global.sweep_30b, the choices screen by screen (run S2), in real Edge: Sell and the sale strip, the phone
// screens, names on two lines, and the wide screens.
// SWEEP30B_S2_SHOTS_DIR=<folder> also writes the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SWEEP30B_S2_SHOTS_DIR ?? "";
const PHONE = [340, 667];
const LONG_NAME = "Golden Penny Premium Long Grain Perfumed Rice 25kg bag from Kumasi";

const SEEDS = {
  sell: `
    await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Generator", pricePesewas: 123456700 });
    await createProduct({ name: ${JSON.stringify(LONG_NAME)}, pricePesewas: 45000 });
    for (const name of ["Bread", "Milo", "Soap", "Sugar"]) await createProduct({ name, pricePesewas: 500 });`,
  empty: `await setPreference("posSetupCompleted", true);`,
  // 24 items (more than the starter list's 20), one with a long name and a long stock chip; two people who owe, one
  // with no phone number (+ Add contact) and a long name.
  shop: `
    await setPreference("posSetupCompleted", true);
    const counted = (name, unit, units, pricePesewas) => createProduct({ name, pricePesewas, costPricePesewas: 100, stock: { trackStock: true, unit, countedQuantityMilli: units * 1000 } });
    await counted("Bread", "piece", 115, 1500);
    await counted("Coca-Cola 500ml", "bottle", 159, 800);
    await counted("Cooking oil 1L", "bottle", 14, 3600);
    for (let n = 1; n <= 21; n += 1) await counted("Item " + String(n).padStart(2, "0"), "piece", 5, 500);
    const dueDate = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    await recordCreditSale({ name: "Kwabena Asamoah-Boateng", phone: "", amountPesewas: 9000, dueDate, now: Date.now() - 86400000 });
    await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2700, dueDate, now: Date.now() - 86400000 });`
};
// The large-amount question is not part of these checks: its limit is set above the sale.
const SELL_ENV = { ...ENV, VITE_LARGE_AMOUNT_CONFIRM_PESEWAS: "1000000000" };

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// The box of the first drawn element of a selector, and whether its own words are cut.
const box = (app, selector) => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length && !one.closest("[inert]"));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, text: el.textContent.replace(/\\s+/g, " ").trim(), cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
})()`);
const noSidewaysScroll = async (app, at) => assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing scrolls sideways`);

async function addOne(app, name) {
  await app.click(`^${name}, `);
  await app.click("^Add \\d");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-summary]")`), `${name} in the sale`);
}
async function cashSale(app) {
  await addOne(app, "Bread");
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "the strip");
  await sleep(300);
}

test("Sell at 340px: a 7-figure total and the words beside it are whole, no tile name over two lines (points 11 and 23)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    await app.open("sell", ...PHONE);
    await app.toSell();
    await app.allItems();
    await sleep(300);
    await shoot(app, "sell-tiles-340");
    const names = await app.evaluate(`[...document.querySelectorAll("[data-tile-name]")].map((el) => ({ name: el.textContent, height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), cut: el.scrollHeight > el.clientHeight + 1 }))`);
    assert.equal(names.length, 6);
    for (const one of names) assert.ok(one.height <= one.line * 2 + 1, `"${one.name}" takes two lines at most (${one.height}px of ${one.line}px lines)`);
    assert.equal(names.find((one) => one.name === LONG_NAME).cut, true, "the long name ends in …");
    await addOne(app, "Generator");
    const s = await readSell(app);
    await shoot(app, "sell-big-total-340");
    checkBar(s, "340 big total");
    assert.equal(s.next.text, "Next · ₵1,234,567.00");
    assert.equal(s.summary.text, "1 item in this sale");
    assert.equal(s.summary.cut, false, `the words are whole (${JSON.stringify(s.summary)})`);
  });
});

test("the sale strip at 340px: Copy receipt after a failed receipt (point 13)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    await app.open("sell", ...PHONE);
    await app.toSell();
    await cashSale(app);
    await app.evaluate(`(() => {
      window.__copied = [];
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copied.push(text); } }, configurable: true });
      window.open = () => { throw new Error("blocked"); };
      return true;
    })()`);
    await app.click("^Send receipt$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [data-copy-receipt]")`), "Copy receipt on the strip");
    await sleep(200);
    await shoot(app, "strip-failed-340");
    const copy = await box(app, "[data-sale-strip] [data-copy-receipt]");
    assert.equal(copy.text, "Copy receipt");
    assert.ok(!copy.cut && copy.height >= 48, `Copy receipt is whole (${JSON.stringify(copy)})`);
    assert.equal(await box(app, "[data-sale-strip] [data-send-receipt]"), null, "in the place of Send receipt");
    await noSidewaysScroll(app, "the strip");
    await app.click("^Copy receipt$");
    await waitFor(async () => (await box(app, "[data-sale-strip] [data-copy-receipt]"))?.text === "Copied", "Copied, in the same place");
    assert.match(await app.evaluate("window.__copied[0]"), /5\.00/, "the receipt is copied");
    assert.equal(await box(app, "[data-sale-strip] [role=alert]"), null, "the failed line is gone");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [data-send-receipt]")`), "Send receipt again");
  });
});

test("the sale strip at 340px with receipts off: Undo and Details fill the width (point 15)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: { ...SELL_ENV, VITE_ENABLE_POS_RECEIPTS: "false" } }, async (app) => {
    await app.open("sell", ...PHONE);
    await app.toSell();
    await cashSale(app);
    await shoot(app, "strip-receipts-off-340");
    const undo = await box(app, "[data-sale-undo]"), details = await box(app, "[data-sale-strip-details]");
    assert.ok(Math.abs(undo.left - 16) < 1 && Math.abs(details.right - 324) < 1 && details.left - undo.right <= 8.5, `the row is full (${undo.left} to ${undo.right}, ${details.left} to ${details.right})`);
    assert.ok(Math.abs(undo.width - details.width) < 1, `equal widths (${undo.width}, ${details.width})`);
  });
});

// The lines the words of an element take, and whether any of them are cut.
const words = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length && !el.closest("[inert]")).map((el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  return { text: el.textContent.trim(), lines: new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size, cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 };
})`);
async function openItems(app, seed, width, height) {
  await app.open(seed, width, height);
  await app.tab("Items");
  await waitFor(() => app.evaluate(`[...document.querySelectorAll("main h1")].some((el) => el.textContent.trim() === "Items")`), `${width}: Items`);
  await sleep(400);
}

test("Items: names on two lines, never cut, and the wide list as tall as the window (points 32 and U30(6))", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [PHONE, [360, 740], [1024, 768], [1280, 720], [1280, 1080]]) {
      const at = `${width}x${height}`;
      await openItems(app, "shop", width, height);
      await shoot(app, `items-${at}`);
      const names = await words(app, "[data-item-name]");
      const cola = names.find((one) => one.text === "Coca-Cola 500ml");
      assert.ok(cola && !cola.cut && cola.lines <= 2, `${at}: Coca-Cola 500ml is whole (${JSON.stringify(cola)})`);
      assert.deepEqual(names.filter((one) => one.cut || one.lines > 2), [], `${at}: every name`);
      await noSidewaysScroll(app, at);
      if (width < 1024) continue;
      const rows = await box(app, "[data-items-rows]"), pane = await box(app, "[data-items-detail]");
      assert.ok(Math.abs(rows.bottom - 4 - pane.bottom) <= 1, `${at}: the list ends where the pane ends (${rows.bottom - 4}, ${pane.bottom})`);
      assert.ok(await app.evaluate(`!!document.querySelector("[data-items-rows] [data-show-more]")`), `${at}: Show more at its end`);
      if (height === 1080) {
        const more = await box(app, "[data-items-rows] [data-show-more]");
        assert.ok(names.length > 5 && rows.bottom - more.bottom < 100 && more.bottom <= rows.bottom, `${at}: the ${names.length} rows and Show more fill it (${more.bottom} of ${rows.bottom})`);
      }
    }
  });
});

test("wide item form at 1280x720: no line is cut where the fields scroll (point 49)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openItems(app, "shop", 1280, 720);
    // 40 with an item, then 41.
    for (const [name, open] of [["edit-item", "^Bread"], ["new-item", "New item$"]]) {
      await app.click(open);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-pane-fields]")`), name);
      await sleep(300);
      await shoot(app, `${name}-1280x720`);
      const seen = await app.evaluate(`(() => {
        const area = document.querySelector("[data-items-pane-fields]");
        const bottom = area.getBoundingClientRect().bottom;
        const lines = [];
        const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent.trim() || walker.currentNode.parentElement.closest(".sr-only")) continue;
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          for (const r of range.getClientRects()) if (r.width > 0) lines.push({ text: walker.currentNode.textContent.trim().slice(0, 40), top: r.top, bottom: r.bottom });
        }
        return { bottom, cut: lines.filter((line) => line.top < bottom - 2 && line.bottom > bottom + 2), count: lines.find((line) => /^Count how many I have/.test(line.text)), under: innerHeight - document.querySelector("[data-items-pane]").getBoundingClientRect().bottom };
      })()`);
      assert.deepEqual(seen.cut, [], `${name}: no line of words is cut at ${seen.bottom}`);
      assert.ok(seen.count.bottom <= seen.bottom, `${name}: Count how many I have is in sight (${JSON.stringify(seen)})`);
      assert.ok(seen.under <= 24, `${name}: little is empty under the form (${seen.under})`);
    }
  });
});

test("Owed at 340px: names beside an amount are whole, the Collect icons are one size, Show … the record on two lines (points 42, U30(4), U30(5))", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", ...PHONE);
    await app.tab("Owed");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-owed-person]").length === 2`), "two people");
    await sleep(300);
    await shoot(app, "owed-340");
    const icons = await app.evaluate(`[...document.querySelectorAll("[data-owed-person] button")].filter((b) => b.textContent.trim() === "Collect").map((b) => { const r = b.querySelector("svg").getBoundingClientRect(); return [r.width, r.height]; })`);
    assert.deepEqual(icons, [[22, 22], [22, 22]], "with and without + Add contact");
    await app.click("Add debt$");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-person-name]").length === 2`), "Who owes you");
    await sleep(300);
    await shoot(app, "who-owes-you-340");
    assert.deepEqual((await words(app, "[data-person-name]")).filter((one) => one.cut), [], "Who owes you: whole names");
    await app.tab("Owed");
    await app.click("^Kwabena");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-record]")`), "the person");
    await sleep(300);
    const [record] = await words(app, "[data-show-record] span");
    await app.evaluate(`document.querySelector("[data-show-record]").scrollIntoView({ block: "center" }), true`);
    await shoot(app, "show-the-record-340");
    assert.equal(record.text, "Show Kwabena Asamoah-Boateng the record");
    assert.ok(!record.cut && record.lines === 2, `whole, on two lines (${JSON.stringify(record)})`);
    await noSidewaysScroll(app, "the person");
  });
});

test("an empty shop has one hint on Sell at 1280px (point 48)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    const hint = "Tap an item to add it to the sale.";
    await app.open("sell", 1280, 720);
    await waitFor(() => app.evaluate(`document.body.innerText.includes(${JSON.stringify(hint)})`), "the hint while there are items");
    await app.open("empty", 1280, 720);
    await app.toSell();
    await app.evaluate(`(document.querySelector('[role="radio"][aria-label="Sell with items"]')?.click(), true)`);
    await sleep(400);
    await shoot(app, "sell-empty-1280");
    assert.equal(await app.evaluate(`document.body.innerText.includes(${JSON.stringify(hint)})`), false);
  });
});
