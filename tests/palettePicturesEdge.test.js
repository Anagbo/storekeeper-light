import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The palette move changes no pixel with the default palette: pictures at 340px of Sell, Items, Owed, Money,
// Menu, Stock and What sells, compared with the pictures of the branch before the move. Tolerance 0.
//   PALETTE_PICTURES=<folder>          keeps the pictures there (run it on the old code)
//   PALETTE_PICTURES_BEFORE=<folder>   compares with the pictures kept there (run it on the new code)
// Without the two variables there is nothing to compare with, so the test is skipped. The pictures are not committed.

const KEEP = process.env.PALETTE_PICTURES;
const BEFORE = process.env.PALETTE_PICTURES_BEFORE;
const skip = !browser ? "no Chrome or Edge found (set HEADER_TEST_BROWSER)" : !KEEP && !BEFORE ? "set PALETTE_PICTURES and PALETTE_PICTURES_BEFORE to compare pictures" : false;

const WIDTH = 340;
// Taller than a phone, so the pictures show most of each screen without scrolling.
const HEIGHT = 1400;

// The same clock in both runs: it starts at 10:00 on 20/12/2026 and runs on from there.
const CLOCK = `(() => {
  const RealDate = Date;
  const start = new RealDate(2026, 11, 20, 10, 0, 5).getTime();
  const now = () => Math.floor(start + performance.now());
  window.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(now()); }
    static now() { return now(); }
  };
})();`;

const SEEDS = {
  shop: `
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Accra Shop");
  const day = 86400000;
  const now = Date.now();
  await createProduct({ name: "Rice", price: "25.00" });
  await createProduct({ name: "Sugar", price: "12.00" });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700, dueDate: "2026-12-10", creditReason: "Rice", now: now - 30 * day });
  await recordCreditSale({ name: "Esi", phone: "0241234567", amountPesewas: 9000, dueDate: "2026-12-21", creditReason: "Sugar", now: now - 2 * day });
  await recordCreditSale({ name: "Kofi", amountPesewas: 4500, creditReason: "Rice", now: now - 3600000 });
  await recordCashSale({ amountPesewas: 5000, paymentMethod: "cash", now: now - 7200000 });
  await recordCashSale({ amountPesewas: 3000, paymentMethod: "cash", now: now - day });
  await recordExpense({ amountPesewas: 1500, paidAmountPesewas: 1500, category: "transport", paidWith: "cash", now: now - 1800000 });`
};

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  if (!el) return false;
  el.click();
  return true;
})()`), selector);
const details = (row) => async (app) => {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, row);
};

const SCREENS = [
  ["Sell", (app) => app.tab("Sell")],
  ["Items", (app) => app.tab("Items")],
  ["Owed", (app) => app.tab("Owed")],
  ["Money", (app) => app.tab("Money")],
  ["Menu", async (app) => { await app.tab("Home"); await app.openMenu(); }],
  ["Stock", details('[data-details-group="HowMyStockFared"]')],
  ["What-sells", details('[data-details-group="WhatSells"]')]
];

// A picture once the screen is still: animations finished, no caret, and two pictures in a row the same.
async function picture(app, what) {
  await app.evaluate(`(() => {
    const style = document.createElement("style");
    style.textContent = "* { caret-color: transparent !important; }";
    document.head.append(style);
    return true;
  })()`);
  let last = "";
  return waitFor(async () => {
    await app.evaluate("document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }), true");
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    const still = data === last;
    last = data;
    if (!still) await sleep(400);
    return still && data;
  }, `${what}: a still picture`);
}

// The number of pixels that differ, and the box they are in (the browser decodes both pictures).
const differences = (app, before, after) => app.evaluate(`(async () => {
  const read = async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  const a = await read(${JSON.stringify(before)});
  const b = await read(${JSON.stringify(after)});
  if (a.width !== b.width || a.height !== b.height) return { size: [a.width, a.height, b.width, b.height] };
  let pixels = 0, left = a.width, top = a.height, right = -1, bottom = -1;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2] && a.data[i + 3] === b.data[i + 3]) continue;
    const x = (i / 4) % a.width, y = Math.floor(i / 4 / a.width);
    pixels += 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return pixels ? { pixels, left, top, right, bottom } : null;
})()`);

test("the seven screens at 340px are pixel for pixel as before the palette move", { skip, timeout: 600_000 }, async () => {
  if (KEEP) mkdirSync(KEEP, { recursive: true });
  const changed = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
    for (const [name, reach] of SCREENS) {
      await app.open("shop", WIDTH, HEIGHT);
      await reach(app);
      await sleep(600);
      const after = await picture(app, name);
      if (KEEP) writeFileSync(join(KEEP, `${name}.png`), Buffer.from(after, "base64"));
      if (!BEFORE) continue;
      const file = join(BEFORE, `${name}.png`);
      assert.ok(existsSync(file), `${name}: no picture from before in ${BEFORE}`);
      const found = await differences(app, readFileSync(file).toString("base64"), after);
      if (found) changed.push({ name, ...found });
    }
  });
  assert.deepEqual(changed, [], "every screen looks exactly as before");
});
