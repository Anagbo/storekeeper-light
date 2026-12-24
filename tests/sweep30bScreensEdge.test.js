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
  empty: `await setPreference("posSetupCompleted", true);`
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

test("an empty shop has one hint on Sell at 1280px (point 48)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    const words = "Tap an item to add it to the sale.";
    await app.open("sell", 1280, 720);
    await waitFor(() => app.evaluate(`document.body.innerText.includes(${JSON.stringify(words)})`), "the hint while there are items");
    await app.open("empty", 1280, 720);
    await app.toSell();
    await app.evaluate(`(document.querySelector('[role="radio"][aria-label="Sell with items"]')?.click(), true)`);
    await sleep(400);
    await shoot(app, "sell-empty-1280");
    assert.equal(await app.evaluate(`document.body.innerText.includes(${JSON.stringify(words)})`), false);
  });
});
