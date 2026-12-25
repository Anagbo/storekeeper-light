import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 8, in real Edge at 340, 800 and 1280: the saved and result screens
// (30, the two Saved as credit screens, Payment received) and the two amber notices on Home.
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;

// A real shop, so the sync notice shows after the first sale.
const SEEDS = {
  shop: `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  await startShops();
  await saveShopName("My shop");
  await setPreference("posSetupCompleted", true);
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700, now: Date.now() - 86400000 });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 3000 } });`
};

const RESULTS = [
  { name: "sale-recorded", title: "Sale recorded", steps: ["sell:amount", "^5$", "^Done"], ready: "[data-result-amount]" },
  { name: "credit-saved", title: "Saved as credit", steps: ["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "^Save · "], ready: "[data-saved-owes]" },
  { name: "debt-saved", title: "Saved as credit", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "], ready: "[data-saved-owes]" },
  { name: "payment-received", title: "Payment received", steps: ["^Owed$", "^Collect($| from Amoto)", "^Received$"], ready: "[data-add-phone]" }
];
const NOTICES = ["Needs attention", "Your shop is only on this phone."];

const has = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);

async function reach(app, screen, width, height) {
  await app.open("shop", width, height);
  await app.steps(screen.steps);
  // On the phone a cash sale stays on Sell with the strip: 30 is behind Details.
  if (screen.name === "sale-recorded") {
    await waitFor(async () => (await has(app, "[data-sale-strip]")) || has(app, screen.ready), "the sale");
    if (await has(app, "[data-sale-strip]")) await app.click("^Details");
  }
  await waitFor(() => has(app, screen.ready), screen.name);
  await sleep(300);
}

// Home after a first sale: both notices.
async function reachHome(app, width, height) {
  await app.open("shop", width, height);
  await app.steps(["sell:amount", "^5$", "^Done"]);
  await sleep(300);
  await app.toHome();
  await waitFor(async () => (await has(app, "[data-stock-notice]")) && has(app, "[data-connect-notice]"), "the two notices");
  await sleep(300);
}

async function shot(app, name) {
  const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${SHOTS}/${name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
}

test("pictures of the batch 8 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of RESULTS) {
      await reach(app, screen, 340, 900);
      await shot(app, screen.name);
    }
    await reachHome(app, 340, 900);
    await shot(app, "home-notices");
  });
});

test("batch 8 at 340, 800 and 1280: the shared header on the result screens, card titles on the notices", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of RESULTS) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        const header = await app.evaluate(HEADER_STATE);
        assert.ok(header, `${at}: the shared header`);
        assert.equal(header.title, screen.title, `${at}: the same words`);
        assert.equal(checkHeader(header, at, { back: false }), "centred", at);
        assert.ok(header.size >= 24, `${at}: the header title size (${header.size}px)`);
      }
      await reachHome(app, width, height);
      const titles = await app.evaluate(`[...document.querySelectorAll("[data-stock-notice] [data-card-title], [data-connect-notice] [data-card-title]")].map((el) => ({ words: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))`);
      assert.deepEqual(titles, NOTICES.map((words) => ({ words, size: 18 })), `notices ${width}`);
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `notices ${width}: nothing overflows`);
    }
  });
});
