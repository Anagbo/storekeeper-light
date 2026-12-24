import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 2, in real Edge: More details and its three screens, with their
// cards, at 340, 800 and 1280. HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
// Two sales of an item with stock that came in, and two people who owe: every card has something to show.
const SEED = `const { recordStockArrived } = await import("./src/db/stock.js");
    const shopId = await openFreshShop();
    await becomeRole(shopId, "owner");
    await setPreference("hideAmounts", false);
    const rice = await createProduct({ name: "Rice", pricePesewas: 1500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 20000, unitCostPesewas: 1000 }], now: Date.now() - 120000 });
    await recordCashSale({ amountPesewas: 3000, attemptId: "batch2-1", now: Date.now() - 60000, saleItems: [{ productId: rice.id, name: "Rice", unit: "piece", quantityMilli: 2000, unitPricePesewas: 1500, total_amount: 3000 }] });
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 2700, attemptId: "batch2-2", now: Date.now() - 1000 });`;

const has = (app, source) => waitFor(() => app.evaluate(source), source);
// Phone: the account sheet. Wide: the sidebar has the row itself.
const moreDetails = async (app) => {
  if (await app.evaluate(`!!document.querySelector("[data-side-nav]")`)) await app.click("^More details");
  else await app.menuRow("More details");
};
const group = (label) => async (app) => {
  await moreDetails(app);
  await has(app, `document.querySelectorAll("[data-details-group]").length === 3`);
  await app.click(`^${label}$`);
};

// Each screen: how to reach it, what shows it is there, its title and the headings the shared parts draw on it.
const SCREENS = [
  {
    name: "more-details", title: "More details", headings: [],
    go: moreDetails, ready: `document.querySelectorAll("[data-details-group]").length === 3`
  },
  {
    name: "what-sells", title: "What sells",
    headings: ["Against the period before", "Sales", "Money in", "How sales were paid", "Best sellers", "Not sold in 30 days", "Busiest days and hours"],
    go: group("What sells"), ready: `!!document.querySelector("[data-what-sells-row]") && !!document.querySelector("[data-money-total]") && !!document.querySelector("[data-busiest] p")`
  },
  {
    name: "stock", title: "Stock", headings: ["Money on your shelf", "Running out soon", "How my stock fared"],
    go: group("Stock"), ready: `!!document.querySelector("[data-stock-row]")`
  },
  {
    name: "customers-and-sellers", title: "Customers and sellers",
    headings: ["Who owes you, by how long", "Customers who paid you most", "Money spent against the period before"],
    go: group("Customers and sellers"), ready: `!!document.querySelector("[data-owed-age-row]") && !!document.querySelector("[data-nothing-spent]")`
  }
];

async function reach(app, screen, width, height) {
  await app.open("shop", width, height);
  await screen.go(app);
  await has(app, screen.ready);
  await sleep(250);
}

test("pictures of the batch 2 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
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
  headings: [...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].map((el) => ({ text: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))
}))()`;

test("batch 2 at 340, 800 and 1280: the shared header, centred or from the left, Back by its name; 17px headings", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: { shop: SEED }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        const page = await app.evaluate(PAGE);
        assert.equal(page.overflow, false, `${at}: nothing overflows`);
        for (const heading of page.headings) assert.ok(heading.size >= 17, `${at} ${heading.text}: 17px or larger (${heading.size})`);
        const texts = page.headings.map(({ text }) => text);
        for (const heading of screen.headings) assert.ok(texts.some((text) => text.startsWith(heading)), `${at}: "${heading}" is a shared heading (${texts.join(" | ")})`);
        const header = await app.evaluate(HEADER_STATE);
        // On wide the sidebar opens More details, so it has no Back; its screens have one (wide_v2 H).
        const kind = checkHeader(header, at, { back: width < 768 || screen.name !== "more-details" });
        assert.equal(header.title, screen.title, `${at}: the same words`);
        // "Customers and sellers" is too long for one line at 340 even from the left: two lines, left-aligned.
        if (screen.name === "customers-and-sellers" && width === 340) assert.equal(kind, "wrapped", `${at}: two lines from the left`);
        else assert.ok(kind !== "wrapped", `${at}: one line (${kind})`);
        // Below 1024px one 48px download button stands beside the title (phone_download), so at 800 the longest title is in
        // the middle too (with Excel and CSV there it had no room).
        if (width >= 768) assert.equal(kind, "centred", `${at}: centred on wide`);
      }
    }
  });
});
