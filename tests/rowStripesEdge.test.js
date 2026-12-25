import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PALETTES } from "../src/theme/palettes.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CLOCK, picture } from "./helpers/paletteScreens.js";
import { stripeOf } from "./helpers/rowStripe.js";
import { checkStrips, stripCounts, STRIPS } from "./helpers/stripChecks.js";

// SLOW tier. rules_global.strips in real Edge at 340px, with ordinary goods: Stock, What sells, Customers and sellers,
// Sale recorded and My money have white strips on a card in the tint of the palette that is on (rules_global.strips took
// the place of the stripes); Items and Owed, whose rows open something, have no strips and no tint. SHOTS=<folder> also makes the pictures and index.html, the palettes side by side; its last
// two rows are the pictures of columnHeadingsEdge.test.js, made with the same folder.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEEDS = {
  shop: `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  const day = 86400000;
  const goods = [["Rice", 2500, 1800], ["Sugar", 1200, 900], ["Milk", 800, 550], ["Cooking oil", 4500, 3700], ["Soap", 600, 400], ["Tomato paste", 700, 500], ["Matches", 100, 60]];
  const items = [];
  for (const [name, price, cost] of goods) {
    const item = await createProduct({ name, pricePesewas: price, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 20000, unitCostPesewas: cost }], now: now - 20 * day });
    items.push({ ...item, price });
  }
  // One sale of every item today, yesterday and the day before: What sells has them all, and all run out within 14 days.
  for (let n = 0; n < 3; n += 1) {
    const saleItems = items.map((item, index) => ({ productId: item.id, name: item.name, unit: "piece", quantityMilli: (6 - (index % 3)) * 1000, unitPricePesewas: item.price, total_amount: (6 - (index % 3)) * item.price }));
    await recordCashSale({ amountPesewas: saleItems.reduce((sum, line) => sum + line.total_amount, 0), attemptId: "stripe-" + n, paymentMethod: "cash", now: now - n * day, saleItems });
  }
  const people = [["Amoto", 2700, 100], ["Esi", 9000, 45], ["Kofi", 4500, 40], ["Yaw", 1500, 3], ["Adjoa", 6100, 2]];
  for (const [name, amountPesewas, days] of people) await recordCreditSale({ name, amountPesewas, creditReason: "Rice", now: now - days * day });
  for (const [category, amountPesewas] of [["transport", 1500], ["rent", 9000], ["utilities", 700]]) await recordExpense({ amountPesewas, paidAmountPesewas: amountPesewas, category, paidWith: "cash", now: now - 1800000 });`
};
// The app's own palette and strength functions, so a palette is changed as Settings Colours changes it.
const EACH_LOAD = `${CLOCK}
const { applyPalette } = await import("./src/theme/applyPalette.js");
const { applyRowStripe } = await import("./src/theme/rowStripe.js");
window.__look = (palette, percent) => { applyPalette(palette); applyRowStripe(String(percent)); return true; };`;

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  if (!el) return false;
  el.click();
  return true;
})()`), selector);
async function details(app, group) {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, `[data-details-group="${group}"]`);
}

// The words of the page and every background on it, as [red, green, blue].
const LOOK = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colour = (el) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = getComputedStyle(el).backgroundColor;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  };
  const main = document.querySelector("main");
  return {
    text: main.textContent,
    lists: main.querySelectorAll("[data-strip-card], [data-strips]").length,
    backgrounds: [...main.querySelectorAll("*")].filter((el) => el.offsetParent).map(colour).filter(Boolean)
  };
})()`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const same = (a, b) => a !== null && a.every((value, i) => Math.abs(value - b[i]) <= 1);
const longLists = (page, count) => page && page.cards.filter(({ tables }) => tables.some(({ strips }) => strips.length > 1)).length >= count;

test("at 340 the read-only lists are white strips on the palette's tint, and Items and Owed have none", { skip }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    const screens = [["Stock", () => details(app, "HowMyStockFared"), 2], ["What sells", () => details(app, "WhatSells"), 2], ["Customers and sellers", () => details(app, "CustomersAndSellers"), 1],
      // Today’s only sale with items, opened from Today’s transactions.
      ["Sale recorded", async () => { await app.menuRow("Today"); await press(app, "main [role=listitem] button, main button[role=listitem]"); }, 1],
      ["My money", () => app.tab("Money"), 4]];
    for (const [at, open, lists] of screens) {
      await app.open("shop", 340, 900);
      await open();
      await waitFor(async () => longLists(await app.evaluate(STRIPS), lists), `${at}: its lists`);
      for (const [palette, percent] of [["default", 7], ["earth", 7], ["charcoal", 15], ["default", 0], ["default", 7]]) {
        await app.evaluate(`__look(${JSON.stringify(palette)}, ${percent})`);
        checkStrips(`${at}, ${palette} at ${percent}`, await app.evaluate(STRIPS), { palette, percent });
      }
      if (at === "Stock") {
        await press(app, "[data-show-more]");
        const more = await waitFor(async () => { const page = await app.evaluate(STRIPS); return Object.values(stripCounts(page)).some((count) => count > 5) && page; }, "Stock: more rows");
        checkStrips("Stock, after Show more", more);
      }
    }
    for (const [tab, name] of [["Items", "Rice"], ["Owed", "Amoto"]]) {
      await app.tab(tab);
      const page = await waitFor(async () => { const now = await app.evaluate(LOOK); return now.text.includes(name) && now; }, `${tab}: its rows`);
      assert.equal(page.lists, 0, `${tab}: no strips`);
      assert.ok(!page.backgrounds.some((colour) => same(colour, rgb(stripeOf("default", 7)))), `${tab}: the tint is nowhere`);
    }
  });
});

test("the pictures of every palette (SHOTS)", { skip: skip || (SHOTS ? false : "set SHOTS=<folder> for the pictures") }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    const all = Object.keys(PALETTES).map((palette) => [palette, 7]);
    const strengths = [0, 10, 15].map((percent) => ["earth", percent]);
    for (const [name, group, width, height, looks] of [
      ["stock", "HowMyStockFared", 340, 1500, [...all, ...strengths]],
      ["what-sells", "WhatSells", 340, 1900, [...all, ...strengths]],
      ["customers", "CustomersAndSellers", 340, 2100, [["default", 7], ["charcoal", 7]]],
      ["stock-wide", "HowMyStockFared", 1280, 900, [["default", 7], ["charcoal", 7]]]
    ]) {
      await app.open("shop", width, height);
      await details(app, group);
      await waitFor(async () => longLists(await app.evaluate(STRIPS), name === "customers" ? 1 : 2), `${name}: its lists`);
      await sleep(300);
      for (const [palette, percent] of looks) {
        await app.evaluate(`__look(${JSON.stringify(palette)}, ${percent})`);
        writeFileSync(join(SHOTS, `${name}-${palette}-${percent}.png`), Buffer.from(await picture(app, `${name} ${palette}`), "base64"));
      }
    }
  });
  const figure = (name, palette, percent, words) => `<figure><figcaption>${words}</figcaption><img src="${name}-${palette}-${percent}.png" alt="${name}, ${words}"></figure>`;
  const row = (title, figures) => `<h2>${title}</h2><div>${figures.join("")}</div>`;
  const palettes = (name) => Object.keys(PALETTES).map((palette) => figure(name, palette, 7, palette));
  const strengthsOf = (name) => [0, 7, 10, 15].map((percent) => figure(name, "earth", percent, `earth, ${percent}`));
  const two = (name) => ["default", "charcoal"].map((palette) => figure(name, palette, 7, palette));
  writeFileSync(join(SHOTS, "index.html"), `<!doctype html><meta charset="utf-8"><title>Row stripes</title>
<style>body{font:17px system-ui;margin:24px}div{display:flex;gap:16px;overflow-x:auto;align-items:flex-start}figure{margin:0;flex:none}figcaption{font-weight:600;padding:8px 0}img{width:340px;border:1px solid #ccc}.wide img{width:900px}</style>
${row("Stock, eight palettes at 7", palettes("stock"))}${row("What sells, eight palettes at 7", palettes("what-sells"))}
${row("Stock, Earth at 0, 7, 10 and 15", strengthsOf("stock"))}${row("What sells, Earth at 0, 7, 10 and 15", strengthsOf("what-sells"))}
${row("Customers and sellers", two("customers"))}<section class="wide">${row("Stock at 1280", two("stock-wide"))}</section>
${["340", "1024", "1280"].map((width) => `<section class="${width === "340" ? "" : "wide"}">${row(`Column headings and Deliveries at ${width}, long name and amount`, ["WhatSells", "CustomersAndSellers", "MyMoney", ...(width === "340" ? [] : ["HowMyStockFared"]), "deliveries"].map((name) => figure("columns", name, width, name)))}</section>`).join("")}
`);
});
