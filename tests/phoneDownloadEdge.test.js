import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cornerTicks } from "./helpers/cornerTicks.js";
import { checkDownload, openDownload } from "./helpers/downloadButton.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { readBook } from "./helpers/exportSample.js";
import { ENV } from "./helpers/lookChecks.js";

// Run S4 in real Edge (rules_global.phone_download, and items_page points 12 and 13): the one download button below 1024px and
// its sheet, the shelf rows on one line, a person in two debt age groups, the place of Items and Amount, and the corner
// ticks of the screens S3b did not open.
// S4_SHOTS_DIR=<folder> also writes the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.S4_SHOTS_DIR ?? "";
const PHONES = [[340, 667], [360, 740]];
const ALL = JSON.stringify(JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities);
const DAY = 86_400_000;

// An owner of two shops. Yam is worth 200.00 on the shelf. Ama owes 10.50 of 12 days ago and 7.50 of 3 days ago; the
// others have one debt each, with a reason.
const seeds = { owner: `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shops = await import("./src/db/shops.js");
  const shopId = await openFreshShop();
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner", capabilities: ${ALL}, planCapabilities: ${ALL}, limits: {}, planId: "any" }, { replace: true });
  for (const [name, units, cost] of [["Yam", 10, 2000], ["Golden Penny Premium Long Grain Perfumed Rice 25kg bag from Kumasi", 100, 45000]]) {
    const item = await createProduct({ name, pricePesewas: cost * 2, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas: cost }] });
  }
  await recordCashSale({ amountPesewas: 1250, attemptId: "edge-s4" });
  const dueDate = new Date(Date.now() + 9 * ${DAY}).toISOString().slice(0, 10);
  const owe = (name, amountPesewas, daysAgo, more) => recordCreditSale({ name, phone: "", amountPesewas, dueDate, now: Date.now() - daysAgo * ${DAY}, ...more });
  const { customerId } = await owe("Ama Boateng", 1050, 12);
  await owe("Ama Boateng", 750, 3, { customerId });
  await owe("Kojo Mensah", 2700, 1, { creditReason: "Rice" });
  await owe("Esi Owusu", 900, 1, { creditReason: "School fees" });
  await owe("Yaw Darko", 900, 1, { creditReason: "Two bags of cement and a box of roofing nails" });` };
const inShop = (run) => withEdgeApp({ seeds, env: ENV }, run);

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function toDetails(app, title) {
  await app.tab("Money");
  await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "the More details row");
  await app.click(`^${title}$`);
}
async function toAllShops(app) {
  await app.tab("Money");
  await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-shop-dropdown]"); row?.click(); return !!row; })()`), "the shop dropdown");
  await app.click("^All shops$");
}
// heading: the words on the row of the button below 1024px. sheets: the first sheet of the Excel file.
const SCREENS = [
  { name: "what-sells", heading: "What sells", go: (app) => toDetails(app, "What sells"), ready: `document.querySelector("[data-money-total]")`, sheet: "Daily summary" },
  { name: "customers-and-sellers", heading: "Customers and sellers", go: (app) => toDetails(app, "Customers and sellers"), ready: `document.querySelector("[data-owed-age-row]")`, sheet: "Money spent" },
  { name: "my-money-all-shops", heading: "My money", go: toAllShops, ready: `document.querySelector("[data-all-shops-rows]")`, sheet: "Daily summary" },
  { name: "stock", heading: "How my stock fared", go: (app) => toDetails(app, "Stock"), ready: `document.querySelector("[data-shelf-row]") && document.querySelector("[data-stock-row]")`, sheet: "Stock now" }
];
async function open(app, { go, ready, name }, width, height) {
  await app.open("owner", width, height);
  await go(app);
  await waitFor(() => app.evaluate(`Boolean(${ready})`), `${name} at ${width}px`);
  await sleep(400);
}

const SHEET = `(() => {
  const sheet = document.querySelector("[data-download-sheet] [role=dialog]");
  if (!sheet) return null;
  const r = sheet.getBoundingClientRect();
  const buttons = [...sheet.querySelectorAll("button")].map((el) => { const b = el.getBoundingClientRect(); return { name: el.getAttribute("aria-label") ?? el.textContent.trim(), tall: b.height >= 48, inside: b.left >= r.left && b.right <= r.right && b.bottom <= innerHeight }; });
  return { title: sheet.querySelector("h2").textContent, handle: !!sheet.querySelector("[data-sheet-handle]"), atBottom: Math.abs(r.bottom - innerHeight) < 1 && r.left >= 0 && r.right <= innerWidth, buttons };
})()`;
const button = (name) => ({ name, tall: true, inside: true });

// The row of an item in Money on your shelf: its words, and whether they are one line.
const shelfRow = (name) => `(() => {
  const row = [...document.querySelectorAll("[data-shelf-row]")].find((el) => el.querySelector("[data-row-name]").textContent === ${JSON.stringify(name)});
  const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size; };
  const item = row.querySelector("[data-row-name]"), amount = row.querySelector("[data-row-fact]");
  const a = item.getBoundingClientRect(), b = amount.getBoundingClientRect(), r = row.getBoundingClientRect();
  return { text: row.textContent.replace(/\\s+/g, " ").trim(), nameLines: lines(item), amountLines: lines(amount), beside: a.right <= b.left && a.top < b.bottom && b.top < a.bottom, inside: b.right <= r.right + 0.5 && r.right <= innerWidth };
})()`;
const AMA = `[...document.querySelectorAll("[data-owed-age-group]")].flatMap((group) => [...group.querySelectorAll("[data-owed-age-row]")].filter((row) => row.textContent.includes("Ama Boateng")).map((row) => [group.getAttribute("data-owed-age-group"), ...[...row.querySelectorAll("[data-row-fact]")].map((el) => el.textContent.replace(/\\s+/g, " ").trim())]))`;
const shownDate = (daysAgo) => { const day = new Date(Date.now() - daysAgo * DAY); return [day.getDate(), day.getMonth() + 1, day.getFullYear()].map((part) => String(part).padStart(2, "0")).join("/"); };

test("the download button and its sheet at 340 and 360px; the shelf rows; a person in two debt groups", { skip, timeout: 300_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "phone-download-"));
  try {
    await inShop(async (app) => {
      for (const [width, height] of PHONES) for (const screen of SCREENS) {
        const at = `${screen.name} at ${width}px`;
        await open(app, screen, width, height);
        await shoot(app, `${screen.name}-${width}`);
        if (screen.name === "stock") {
          const yam = await app.evaluate(shelfRow("Yam"));
          assert.deepEqual(yam, { text: "Yam ₵200.00", nameLines: 1, amountLines: 1, beside: true, inside: true }, `${at}: the shelf row on one line`);
          const rice = await app.evaluate(shelfRow("Golden Penny Premium Long Grain Perfumed Rice 25kg bag from Kumasi"));
          assert.ok(rice.nameLines > 1 && rice.amountLines === 1 && rice.beside && rice.inside, `${at}: a long name wraps, the amount stays right (${JSON.stringify(rice)})`);
        }
        if (screen.name === "customers-and-sellers") assert.deepEqual(await app.evaluate(AMA), [["to30", "₵10.50", `Owing since ${shownDate(12)}`], ["to7", "₵7.50", `Owing since ${shownDate(3)}`]], at);
        await checkDownload(app, screen.heading, at);
        if (screen.name === "stock") await shoot(app, `stock-how-my-stock-fared-${width}`);

        await openDownload(app);
        const sheet = await waitFor(() => app.evaluate(SHEET), `${at}: the sheet`);
        assert.deepEqual(sheet, { title: "Download", handle: true, atBottom: true, buttons: ["Close", "Excel", "CSV"].map(button) }, at);
        if (width !== 360) continue;
        if (screen.name === "what-sells" || screen.name === "stock") await shoot(app, `${screen.name}-sheet-${width}`);
        const place = join(folder, screen.name);
        await app.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: place });
        await app.click("^Excel$");
        const file = await waitFor(() => existsSync(place) && readdirSync(place).find((one) => one.endsWith(".xlsx")), `${at}: the file`);
        assert.ok(file.startsWith(`${screen.sheet} 20`), `${at}: ${file}`);
        assert.equal((await readBook(readFileSync(join(place, file)))).worksheets[0].name, screen.sheet, at);
        await app.click("^Close$");
        await waitFor(async () => !(await app.evaluate(SHEET)), `${at}: closed`);
      }
    });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test("at 1280px Excel and CSV are beside the title as before; the shelf row is one line there too", { skip, timeout: 300_000 }, async () => {
  await inShop(async (app) => {
    for (const screen of SCREENS) {
      const at = `${screen.name} at 1280px`;
      await open(app, screen, 1280, 800);
      await shoot(app, `${screen.name}-1280`);
      const seen = await app.evaluate(`(() => {
        const bar = document.querySelector("[data-header-bar]").getBoundingClientRect();
        const title = document.querySelector("[data-header-title]").getBoundingClientRect();
        return { download: document.querySelectorAll("[data-download]").length, buttons: [...document.querySelectorAll("[data-export]")].map((el) => { const r = el.getBoundingClientRect(); return [el.textContent, Math.round(r.width), r.height, !!el.closest("[data-header-right]"), r.left > title.right && r.right <= bar.right + 0.5]; }), sideways: document.documentElement.scrollWidth > innerWidth };
      })()`);
      assert.deepEqual(seen, { download: 0, buttons: [["Excel", 120, 56, true, true], ["CSV", 120, 56, true, true]], sideways: false }, at);
      if (screen.name === "stock") assert.deepEqual(await app.evaluate(shelfRow("Yam")), { text: "Yam ₵200.00", nameLines: 1, amountLines: 1, beside: true, inside: true }, at);
    }
  });
});

const MODE = `(() => {
  const group = document.querySelector('[role="radiogroup"][aria-label="How are you selling?"]');
  if (!group?.offsetParent) return null;
  const chosen = group.querySelector("[aria-checked=true]").textContent.trim();
  return { chosen, places: [...group.querySelectorAll("[role=radio]")].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }) };
})()`;
test("Sell at 340 and 360px: Items and Amount have the same place and size in both modes (items_page point 12)", { skip, timeout: 300_000 }, async () => {
  await inShop(async (app) => {
    for (const [width, height] of PHONES) {
      await app.open("owner", width, height);
      await app.toSell();
      await app.allItems();
      const places = {};
      for (const mode of ["Items", "Amount"]) {
        if (mode === "Amount") await app.sellByAmount();
        await waitFor(async () => (await app.evaluate(MODE))?.chosen === mode, `${mode} at ${width}px`);
        await sleep(300);
        await shoot(app, `sell-${mode.toLowerCase()}-${width}`);
        ({ places: places[mode] } = await app.evaluate(MODE));
      }
      assert.deepEqual(places.Amount, places.Items, `${width}px`);
    }
  });
});

const WHEN = ["sell:amount", "^5$", "^Owe$", "Kojo Mensah", "^Next"];
// [screen, steps, a chip or tile that must be measured with its own tick or badge on, or null].
const TICK_SCREENS = [
  ["when-will-they-pay-reasons", WHEN, null],
  ["when-will-they-pay-reason-chosen", [...WHEN, "^School fees$"], "School fees"],
  ["when-will-they-pay-long-reason-chosen", [...WHEN, "^Two bags of cement"], "Two bags of cement and a box of roofing nails"],
  ["correct-balance-reason-chosen", ["tab:Owed", "^Open Kojo", "^Correct balance", "^Wrong amount entered$"], "Wrong amount entered"],
  ["stock-arrived-item-tapped", ["tab:Items", "^Stock arrived$", "^Yam"], /^Yam .*\+1$/],
  ["stock-arrived-from-suppliers", ["tab:Money", "See list|^You owe suppliers", "^Stock arrived$", "^Golden Penny"], /^Golden Penny .*\+1$/],
  ["my-money-date-range", ["tab:Money", "^Other dates$", "^Last month$"], /–/]
];
test("no corner tick covers words on the screens S3b did not open, at 340 and 360px (items_page point 13)", { skip, timeout: 300_000 }, async () => {
  const wrong = [], checked = [];
  await inShop(async (app) => {
    for (const [width, height] of PHONES) for (const [name, steps, chosen] of TICK_SCREENS) {
      await app.open("owner", width, height);
      await app.steps(steps);
      await sleep(400);
      await shoot(app, `ticks-${name}-${width}`);
      const ticks = await cornerTicks(app);
      checked.push(`${width} ${name}: ${ticks.map((one) => `${one.name}${one.own ? " (chosen)" : ""}`).join("; ")}`);
      if (!ticks.length) wrong.push(`${name} at ${width}px: nothing to check`);
      if (chosen && !ticks.some((one) => one.own && (chosen instanceof RegExp ? chosen.test(one.name) : one.name === chosen))) wrong.push(`${name} at ${width}px: ${chosen} is not chosen (${checked.at(-1)})`);
      wrong.push(...ticks.filter((one) => one.covers).map((one) => `${name} at ${width}px: ${one.name}`));
    }
  });
  if (SHOTS) writeFileSync(join(SHOTS, "ticks-checked.txt"), checked.join("\n"));
  assert.deepEqual(wrong, []);
});
