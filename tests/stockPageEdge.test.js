import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkDownload, openDownload } from "./helpers/downloadButton.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The order of the Stock page in real Edge (rules_global.stock_page_order point 1): the header row with the download
// button, How my stock fared, Money on your shelf, Running out soon.
// STOCK_SHOTS_DIR=<folder> also writes the pictures, and where Money on your shelf starts at 340px.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.STOCK_SHOTS_DIR ?? "";
const ALL = JSON.stringify(JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities);

// An owner whose 12 deliveries came in today.
const seeds = { owner: `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${ALL}, planCapabilities: ${ALL}, limits: {}, planId: "any" }, { replace: true });
  for (const name of ["Rice", "Yam", "Milk", "Soap", "Salt", "Sugar", "Oil", "Tea", "Bread", "Beans", "Maize", "Candles"]) {
    const item = await createProduct({ name, pricePesewas: 1200, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10000, unitCostPesewas: 900 }] });
  }` };

async function openStock(app, width, height) {
  await app.open("owner", width, height);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "the More details row");
  await app.click("^Stock$");
  await waitFor(() => app.evaluate(`document.fonts.status === "loaded" && !!document.querySelector("[data-stock-row]") && !!document.querySelector("[data-shelf-row]") && !!document.querySelector("[data-run-out-list]")`), `Stock at ${width}px`);
  await sleep(300);
}
async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// The parts of the page from top to bottom, by where they start; the row of the section holds no button.
const PAGE = `(() => {
  const top = (selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? null;
  const heading = document.querySelector("#stock-fared-heading");
  const places = { header: top("[data-header-bar]"), fared: heading.getBoundingClientRect().top, periods: top("[data-period-choice]"), note: top("[data-deliveries-note]"), deliveries: top("[data-stock-row]"), shelf: top("[data-shelf-row]"), runOut: top("[data-run-out-list]") };
  const line = heading.getBoundingClientRect();
  return {
    order: Object.entries(places).sort((left, right) => left[1] - right[1]).map(([name]) => name),
    onHeadingRow: [...document.querySelectorAll("[data-download], [data-export]")].filter((el) => { const r = el.getBoundingClientRect(); return r.top < line.bottom && r.bottom > line.top; }).length,
    sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;
const HEADER = `(() => {
  const bar = document.querySelector("[data-header-bar]");
  const back = bar.querySelector('button[aria-label^="Back"], [data-back], button').getBoundingClientRect();
  const download = document.querySelector("[data-download]").getBoundingClientRect();
  const words = document.createRange();
  words.selectNodeContents(bar.querySelector("h1, h2"));
  const title = words.getBoundingClientRect();
  return { sameTop: Math.abs(back.top - download.top) <= 1, offCentre: Math.round(Math.abs((title.left + title.right) / 2 - innerWidth / 2)) };
})()`;
// Pixels from the top of the page to the card Money on your shelf.
const SHELF_STARTS = `(() => {
  const card = document.querySelector("[data-stock-cards]");
  let scrolled = 0;
  for (let el = card; el; el = el.parentElement) scrolled += el.scrollTop;
  return Math.round(card.getBoundingClientRect().top + scrolled);
})()`;

test("Stock at 340 and 360px: the download button is in the header row; How my stock fared is above Money on your shelf", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      const at = `${width}px`;
      await openStock(app, width, height);
      await shoot(app, `stock-top-${width}`);
      const page = await app.evaluate(PAGE);
      assert.deepEqual(page.order, ["header", "fared", "periods", "note", "deliveries", "shelf", "runOut"], at);
      assert.deepEqual([page.onHeadingRow, page.sideways], [0, false], `${at}: no button on the row of the section`);
      await checkDownload(app, "Stock", at);
      assert.deepEqual(await app.evaluate(HEADER), { sameTop: true, offCentre: 0 }, `${at}: beside Back, the title in the middle`);

      const starts = [await app.evaluate(SHELF_STARTS)];
      await app.click("^Show more$");
      await waitFor(async () => (await app.evaluate(`document.querySelectorAll("[data-stock-row]").length`)) === 10, `${at}: 10 deliveries`);
      starts.push(await app.evaluate(SHELF_STARTS));
      if (SHOTS) writeFileSync(join(SHOTS, `shelf-starts-${width}.txt`), `${width}px: Money on your shelf starts at ${starts[0]}px with 5 deliveries, ${starts[1]}px with 10\n`);
      await app.evaluate(`document.querySelector("[data-stock-cards]").scrollIntoView({ block: "start" })`);
      await sleep(300);
      await shoot(app, `stock-shelf-${width}`);
      if (width !== 360) continue;
      await openDownload(app);
      await sleep(400);
      await shoot(app, `stock-sheet-${width}`);
    }
  });
});

test("Stock at 1280px: Excel and CSV beside the title, and the same order, the two cards side by side", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    await openStock(app, 1280, 800);
    await shoot(app, "stock-top-1280");
    const page = await app.evaluate(PAGE);
    assert.deepEqual(page.order.slice(0, 5), ["header", "fared", "periods", "note", "deliveries"]);
    assert.deepEqual([page.onHeadingRow, page.sideways], [0, false]);
    assert.deepEqual(await app.evaluate(`(() => {
      const title = document.querySelector("[data-header-title]").getBoundingClientRect();
      const cards = [...document.querySelector("[data-stock-cards]").children].map((el) => el.getBoundingClientRect());
      const deliveries = [...document.querySelectorAll("[data-stock-row]")].map((el) => el.getBoundingClientRect().bottom);
      return {
        download: document.querySelectorAll("[data-download]").length,
        buttons: [...document.querySelectorAll("[data-export]")].map((el) => { const r = el.getBoundingClientRect(); return [el.textContent, !!el.closest("[data-header-right]"), r.left > title.right]; }),
        underDeliveries: cards.every((card) => card.top >= Math.max(...deliveries)),
        sideBySide: cards.length === 2 && cards[0].top === cards[1].top && cards[0].right <= cards[1].left
      };
    })()`), { download: 0, buttons: [["Excel", true, true], ["CSV", true, true]], underDeliveries: true, sideBySide: true });
    await app.evaluate(`document.querySelector("[data-stock-cards]").scrollIntoView({ block: "end" })`);
    await sleep(300);
    await shoot(app, "stock-shelf-1280");
  });
});
