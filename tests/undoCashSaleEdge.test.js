import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// V2-6 run 3 (rules_global.undo_cash_sale), real Edge at 340x667 and 360x740: the strip with Undo (counting, ended,
// refused), Undo itself, Details with the question, the undone Details and the muted row on 24. The strip's height and
// tile rows with a receipt message are in saleStripEdge.test.js.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740]];
const ROWS = { 340: 3, 360: 4 };
const SHOTS = process.env.UNDO_SHOTS || "";
const ITEMS = ["Bread", "Coffee", "Soap", "Rice", "Milo", "Eggs", "Sardine", "Tomato", "Onion", "Oil", "Salt", "Sugar", "Gari", "Beans"];
const SEEDS = { shop: `
  await setPreference("posSetupCompleted", true);
  ${ITEMS.map((name) => `await createProduct({ name: "${name}", pricePesewas: ${name === "Rice" ? 1234500 : 500} });`).join("\n  ")}
  window.__db = db;` };
const APP_ENV = { ...ENV, VITE_LARGE_AMOUNT_CONFIRM_PESEWAS: "100000000" };

const MEASURE = `(() => {
  const box = (el) => el.getBoundingClientRect();
  const shown = (el) => el && el.getClientRects().length > 0;
  const buttons = [...document.querySelectorAll("main button, [data-sale-strip] button, [role=alertdialog] button")].filter((b) => shown(b) && !b.closest("[data-item-tile]"));
  const pinned = document.querySelector("[data-sell-stack]") || document.querySelector("[data-sell-bar]");
  const top = box(document.querySelector("[data-page-area]")).top;
  const bottom = shown(pinned) ? box(pinned).top : innerHeight;
  const tops = new Map();
  for (const tile of document.querySelectorAll("[data-item-tile]")) if (shown(tile)) {
    const r = box(tile);
    const key = Math.round(r.top);
    tops.set(key, (tops.get(key) ?? true) && r.top >= top - 0.5 && r.bottom <= bottom + 0.5);
  }
  const undo = document.querySelector("[data-sale-undo]");
  return {
    overflow: document.documentElement.scrollWidth > innerWidth,
    outside: buttons.filter((b) => box(b).left < -0.5 || box(b).right > innerWidth + 0.5).map((b) => b.textContent.trim()),
    undo: shown(undo) ? { text: undo.textContent.replace(/\\s+/g, " ").trim(), disabled: undo.disabled, width: box(undo).width, height: box(undo).height, left: box(undo).left } : null,
    stripHeight: shown(document.querySelector("[data-sale-strip]")) ? box(document.querySelector("[data-sale-strip]")).height : 0,
    fullRows: [...tops.values()].filter(Boolean).length
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
const has = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const text = (app) => app.evaluate("document.body.innerText");

async function cashSale(app) {
  await app.toSell();
  await waitFor(() => has(app, "[data-item-tile]"), "the tiles");
  await app.click("^Rice, ");
  await app.click("^Add \\d");
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => has(app, "[data-sale-strip] [data-sale-undo]"), "Undo on the strip");
  // Every item showing (rules_global.sell_tiles_four), so the tile rows behind the strip can be counted.
  await app.allItems();
}

function fits(m, at) {
  assert.equal(m.overflow, false, at("nothing overflows sideways"));
  assert.deepEqual(m.outside, [], at("every button is inside the screen"));
  if (m.undo) assert.ok(m.undo.height >= 48 && m.undo.width >= 48, at(`Undo is 48px or more (${m.undo.width} x ${m.undo.height})`));
}

for (const [width, height] of SIZES) {
  const at = (what) => `${width}x${height} ${what}`;
  test(`the strip with Undo at ${width}: counts down, ends disabled without moving; a refused undo keeps the tile rows; Undo clears it`, { skip: SKIP, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: APP_ENV }, async (app) => {
      await app.open("shop", width, height);
      await cashSale(app);
      const counting = await app.evaluate(MEASURE);
      await shot(app, `undo-strip-${width}`);
      assert.match(counting.undo.text, /^Undo ?\d+s$/, at("the seconds"));
      assert.equal(counting.undo.disabled, false);
      fits(counting, at);
      assert.ok(counting.fullRows >= ROWS[width], at(`${counting.fullRows} full tile rows`));

      // Refused: the saved sale is older than ten seconds.
      await app.evaluate(`window.__db.transactions.where("type").equals("sale").modify((row) => { row.createdAt -= 11000; }).then(() => true)`);
      await app.click("^Undo$");
      await waitFor(async () => (await text(app)).includes("Could not undo this sale."), "the failure line");
      const refused = await app.evaluate(MEASURE);
      await shot(app, `undo-refused-${width}`);
      fits(refused, at);
      assert.ok(refused.stripHeight <= 133 && refused.fullRows >= ROWS[width], at(`refused: ${refused.stripHeight}px, ${refused.fullRows} rows`));

      // The ten seconds end: still there, disabled, in the same place.
      await waitFor(async () => (await app.evaluate(MEASURE)).undo.disabled, "the ten seconds", 15_000);
      const ended = await app.evaluate(MEASURE);
      await shot(app, `undo-ended-${width}`);
      assert.equal(ended.undo.text, "Undo");
      assert.deepEqual([ended.undo.left, ended.undo.width], [counting.undo.left, counting.undo.width], at("nothing moves"));

      // The next sale, undone in time: the strip goes and Sell is normal.
      await cashSaleAgain(app);
      await app.click("^Undo$");
      await waitFor(async () => !(await has(app, "[data-sale-strip]")), "the strip gone");
      assert.equal(await app.evaluate(`window.__db.transactions.where("type").equals("income_reversal").count()`), 1);
      fits(await app.evaluate(MEASURE), at);
    });
  });

  test(`Details and 24 at ${width}: the question, the undone state, the muted row`, { skip: SKIP, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: APP_ENV }, async (app) => {
      await app.open("shop", width, height);
      await cashSale(app);
      await app.click("^Details$");
      await waitFor(async () => (await app.evaluate(MEASURE)).undo?.disabled === false && (await text(app)).includes("Copy receipt"), "Details with Undo");
      fits(await app.evaluate(MEASURE), at);
      await shot(app, `undo-details-${width}`);
      await app.click("^Undo$");
      await waitFor(async () => (await text(app)).includes("Undo this sale?"), "the question");
      fits(await app.evaluate(MEASURE), at);
      await shot(app, `undo-question-${width}`);
      await app.evaluate(`([...document.querySelectorAll("[role=alertdialog] button")].find((b) => b.textContent.trim() === "Undo").click(), true)`);
      await waitFor(() => has(app, "[data-sale-undone]"), "the undone state");
      const words = await text(app);
      assert.match(words, /Undone/);
      assert.doesNotMatch(words, /Send receipt|Copy receipt|Sale recorded/);
      fits(await app.evaluate(MEASURE), at);
      await shot(app, `undone-details-${width}`);
      await app.click("^Done$");
      await waitFor(async () => (await has(app, "[data-item-tile]")) && !(await has(app, "[data-sale-strip]")), "Sell without the strip");
      await app.toHome();
      await app.click("Today’s transactions");
      await waitFor(() => has(app, "[data-row-open] [data-chip=undone]"), "the muted row");
      fits(await app.evaluate(MEASURE), at);
      assert.equal(await app.evaluate(`document.querySelector("[data-row-open] [data-row-amount]").textContent`), "₵12,345.00", at("no plus"));
      await shot(app, `undone-24-${width}`);
    });
  });
}

// A second sale while the first one's strip still shows: wait for a strip that is counting again.
async function cashSaleAgain(app) {
  await app.click("^Rice, ");
  await app.click("^Add \\d");
  await waitFor(async () => !(await has(app, "[data-sale-strip]")), "the strip ended by the next item");
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => has(app, "[data-sale-strip] [data-sale-undo]:not([disabled])"), "Undo on the new strip");
}
