import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 1, in real Edge: the tabs, Who owes you, Edit item and the starter
// list at 340, and at 800 and 1280 the ones drawn by the same parts there (the wide-only screens are batch 13).
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const SEED = `await setPreference("posSetupCompleted", true);
    await setPreference("hideAmounts", false);
    await createProduct({ name: "Rice", pricePesewas: 1500 });
    await createProduct({ name: "A very long item name for a very long header title", pricePesewas: 300 });
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 2700, now: Date.now() - 1000 });
    await recordCashSale({ amountPesewas: 123456, saleItems: [], now: Date.now() - 60000 });`;

const has = (app, source) => waitFor(() => app.evaluate(source), source);

// Each screen: how to reach it, what shows it is there, and its header (null: no visible title, as before).
const SCREENS = [
  { name: "home", go: async (app) => app.toHome(), ready: `!!document.querySelector("[data-owed-card]")`, header: { title: null, back: false }, phoneHeader: null, wide: true },
  { name: "sell-items", go: async (app) => app.toSell(), ready: `!!document.querySelector("[data-item-tile]")`, phoneHeader: null },
  { name: "sell", go: async (app) => app.sellByAmount(), ready: `!!document.querySelector("main output")`, header: { title: "Sell", back: false }, phoneHeader: null, wide: true },
  { name: "owed", go: async (app) => app.tab("Owed"), ready: `!!document.querySelector("[data-owed-summary]")`, phoneHeader: null },
  { name: "today", go: async (app) => app.menuRow("Today’s transactions"), ready: `!!document.querySelector("[data-summary=money-in]")`, phoneHeader: { title: "Today’s transactions", back: true } },
  { name: "who-owes-you", go: async (app) => { await app.tab("Owed"); await app.click("Add debt$"); }, ready: `/Amoto/.test(document.querySelector("main").textContent)`, header: { title: "Who owes you?", back: false }, wide: true },
  // A tab: no Back (sweep_30b point 22, 24 Dec 2026).
  { name: "my-items", go: async (app) => app.tab("Items"), ready: `/Rice/.test(document.querySelector("main").textContent)`, phoneHeader: { title: "Items", back: false } },
  { name: "edit-item", go: async (app) => { await app.tab("Items"); await app.click("^A very long item name"); }, ready: `!!document.querySelector("[data-cost-field]")`, phoneHeader: { title: "A very long item name for a very long header title", back: true } },
  { name: "starter-list", go: async (app) => { await app.tab("Items"); await app.click("Add from starter list$"); }, ready: `!!document.querySelector("main [aria-pressed]")`, header: { title: null, back: true } }
];

async function reach(app, screen, width, height) {
  await app.open("shop", width, height);
  await screen.go(app);
  await has(app, screen.ready);
  await sleep(250);
}

test("pictures of the batch 1 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: { shop: SEED }, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await reach(app, screen, 340, 900);
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${SHOTS}/${screen.name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

const PAGE = `(() => ({
  overflow: document.documentElement.scrollWidth > innerWidth,
  h1: [...document.querySelectorAll("main h1")].map((el) => ({ text: el.textContent.trim(), shown: el.getBoundingClientRect().width > 2 })),
  headings: [...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].map((el) => ({ text: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))
}))()`;

test("batch 1 at 340, 800 and 1280: the shared header, centred or from the left, Back by its name; 17px headings", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: { shop: SEED }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      const wide = width >= 768;
      for (const screen of SCREENS.filter((entry) => !wide || entry.wide)) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        const expected = !wide && screen.phoneHeader !== undefined ? screen.phoneHeader : screen.header;
        const page = await app.evaluate(PAGE);
        assert.equal(page.overflow, false, `${at}: nothing overflows`);
        for (const heading of page.headings) assert.ok(heading.size >= 17, `${at} ${heading.text}: 17px or larger (${heading.size})`);
        const header = await app.evaluate(HEADER_STATE);
        if (!expected) {
          assert.equal(header, null, `${at}: no header row, as before`);
          assert.equal(page.h1.some((h1) => h1.shown), false, `${at}: no visible title`);
          continue;
        }
        // 17: Back is in the bottom row on the phone and at the top on wide (wide_v2 H).
        const back = wide && screen.name === "who-owes-you" ? true : expected.back;
        const kind = checkHeader(header, at, { back });
        if (expected.title) assert.equal(header.title, expected.title, `${at}: the same words`);
        if (screen.name === "edit-item") assert.equal(kind, "wrapped", `${at}: the long name starts from the left`);
        else assert.ok(kind !== "wrapped", `${at}: one line (${kind})`);
      }
    }
  });
});
