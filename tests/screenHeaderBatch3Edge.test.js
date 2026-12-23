import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 3, in real Edge: deliveries, stock, money spent, suppliers, the
// customer record and signature, and Add a shop, at 340, 800 and 1280. HEADER_SHOTS_DIR=<folder> saves pictures
// at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
// An item that is low after one delivery, a supplier the shop owes and a customer who owes.
const SEED = `const { recordStockArrived } = await import("./src/db/stock.js");
    const shopId = await openFreshShop();
    await becomeRole(shopId, "owner");
    await setPreference("hideAmounts", false);
    const sugar = await createProduct({ name: "Sugar", pricePesewas: 1500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 1000 } });
    await recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 2000, unitCostPesewas: 1000 }], now: Date.now() - 120000 });
    await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash" });
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 7000, attemptId: "batch3-1", now: Date.now() - 1000 });`;

const has = (app, source) => waitFor(() => app.evaluate(source), source);
const phone = (width) => width < 768;
const lowStock = (main) => (app) => app.steps(["tab:Home", "^See low stock$", main]);
const amoto = (action) => async (app, width) => {
  await app.tab("Owed");
  if (phone(width)) await app.click("^Open Amoto’s details$");
  await app.click(action);
};
const titled = (title) => `[...document.querySelectorAll("h1")].some((h) => h.offsetParent && h.textContent.trim() === ${JSON.stringify(title)})`;

// bottom: on the phone Back is in the bottom row, so the header has none.
const SCREENS = [
  {
    name: "deliveries", title: "Deliveries", headings: ["Arrived"], ready: `!!document.querySelector("[data-delivery]")`,
    go: async (app) => { await app.tab("Items"); await app.click("^Sugar"); await app.click("^Deliveries$"); }
  },
  { name: "stock-arrived", title: "Stock arrived", bottom: true, headings: [], go: lowStock("^Stock arrived$") },
  { name: "count-stock", title: "Count stock", headings: [], go: lowStock("^Count stock$") },
  { name: "money-spent", title: "Money spent", bottom: true, headings: [], go: (app) => app.steps(["tab:Home", "^Money spent"]) },
  {
    name: "stock-on-credit", title: "Stock on credit", bottom: true, headings: ["Who do you owe?"],
    go: (app) => app.steps(["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$"])
  },
  {
    name: "you-owe-suppliers", title: "You owe suppliers", headings: [], ready: `!!document.querySelector("[data-supplier]")`,
    go: async (app) => { await app.tab("Money"); await app.click("See list|^You owe"); }
  },
  { name: "record", title: "Amoto", headings: [], section: true, go: amoto("^Show Amoto the record$") },
  { name: "signature", title: "Please sign", headings: [], go: amoto("^Get signature$") },
  {
    // On wide 86 is a pane of Settings (wide_v2 F): a card title in the pane, no header of its own.
    name: "add-shop", title: "Add a shop", headings: [], phoneOnly: true, ready: `!!document.querySelector("[data-add-shop-note]")`,
    go: async (app, width) => { if (phone(width)) await app.menuRow("Settings"); else await app.click("^Settings$"); await app.click("^Add a shop"); }
  }
];

async function reach(app, screen, width, height) {
  await app.open("shop", width, height);
  await screen.go(app, width);
  await has(app, titled(screen.title));
  if (screen.ready) await has(app, screen.ready);
  await sleep(250);
}

test("pictures of the batch 3 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: { shop: SEED }, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await reach(app, screen, 340, 900);
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(`${SHOTS}/${screen.name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

const PAGE = `(() => ({
  overflow: document.documentElement.scrollWidth > innerWidth,
  headings: [...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].map((el) => ({ text: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize), section: el.hasAttribute("data-section-heading") }))
}))()`;

test("batch 3 at 340, 800 and 1280: the shared header, centred, Back by its name; 17px headings", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: { shop: SEED }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        if (screen.phoneOnly && !phone(width)) continue;
        await reach(app, screen, width, height);
        const page = await app.evaluate(PAGE);
        assert.equal(page.overflow, false, `${at}: nothing overflows`);
        for (const heading of page.headings) assert.ok(heading.size >= 17, `${at} ${heading.text}: 17px or larger (${heading.size})`);
        const texts = page.headings.map(({ text }) => text);
        for (const heading of screen.headings) assert.ok(texts.some((text) => text.startsWith(heading)), `${at}: "${heading}" is a shared heading (${texts.join(" | ")})`);
        if (screen.section) assert.ok(page.headings.some(({ section }) => section), `${at}: a section heading`);
        const header = await app.evaluate(HEADER_STATE);
        const kind = checkHeader(header, at, { back: !(screen.bottom && phone(width)) });
        assert.equal(header.title, screen.title, `${at}: the same words`);
        // "You owe suppliers" does not fit centred at 340: one line from just after Back.
        const expected = screen.name === "you-owe-suppliers" && width === 340 ? "left" : "centred";
        assert.equal(kind, expected, `${at}: ${expected}`);
      }
    }
  });
});
