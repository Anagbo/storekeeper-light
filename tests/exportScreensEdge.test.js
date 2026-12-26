import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDownload, openDownload } from "./helpers/downloadButton.js";
import { browser, EXCEL_FILE, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { headingsOf, readBook, shownIn } from "./helpers/exportSample.js";
import { ENV } from "./helpers/lookChecks.js";

// Excel and CSV at the top of Stock and of Customers and sellers in real Edge, at 340px and 1280px: a tap puts a file on
// the disk, a salesperson does not reach them, and a shop with too many sales gets the words and not the library. What
// sells and My money: tests/exportEdge.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

async function seedShop() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const rice = await createProduct({ name: "Rice", pricePesewas: 1000, costPricePesewas: 600, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 5000 } });
  const { recordStockArrived } = await import("./src/db/stock.js");
  await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 4000, unitCostPesewas: 600 }] });
  await recordCashSale({ amountPesewas: 2000, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 2000, unit: "piece", unitPricePesewas: 1000 }], attemptId: "edge-screens" });
  await recordExpense({ category: "transport", amountPesewas: 1500, paidAmountPesewas: 1500, paidWith: "cash", note: "Taxi" });
  return shopId;
}
// 7,001 sales of today from the keypad, two rows each: one sale more than a file takes.
async function seedMany() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const start = new Date().setHours(0, 0, 0, 0);
  await db.transactions.bulkAdd(Array.from({ length: 7001 }, (_, index) => ({
    id: `0190aaaa-0000-7000-8000-${String(index).padStart(12, "0")}`, shopId, type: "sale", amountPesewas: 100, total_amount: 100, paymentType: "cash", payment_method: "cash",
    cashReceivedPesewas: 100, momoReceivedPesewas: 0, items_json: "[]", createdAt: start + index, updatedAt: start + index
  })));
}
const SEEDS = {
  owner: `await (${seedShop})();`,
  salesperson: `const shopId = await (${seedShop})(); await becomeRole(shopId, "salesperson");`,
  many: `await (${seedMany})();`
};

const BUTTONS = `(() => {
  const root = document.querySelector("[data-export-buttons]");
  if (!root || document.fonts.status !== "loaded") return null;
  root.scrollIntoView({ block: "center" });
  const main = document.querySelector("main");
  const inside = main.getBoundingClientRect();
  const buttons = [...root.querySelectorAll("button")].map((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return { text: el.textContent, size: getComputedStyle(el).fontSize, height: r.height, width: r.width, top: r.top, x, y, over: el.scrollWidth > el.clientWidth, out: r.left < inside.left - 0.5 || r.right > inside.right + 0.5, reached: el.contains(document.elementFromPoint(x, y)) };
  });
  const line = root.querySelector("[role=alert]");
  return {
    buttons, sideways: document.documentElement.scrollWidth > innerWidth, inSheet: !!root.closest("[data-download-sheet]"), atRight: Math.abs(root.getBoundingClientRect().right - buttons[1].x - buttons[1].width / 2) <= 1, inHeader: !!root.closest("[data-header-right]"),
    line: line && { text: line.textContent, size: getComputedStyle(line).fontSize, over: line.scrollWidth > line.clientWidth, under: line.getBoundingClientRect().top >= buttons[0].top + buttons[0].height }
  };
})()`;
const LIBRARY_LOADS = `performance.getEntriesByType("resource").filter(({ name }) => name.endsWith(${JSON.stringify(EXCEL_FILE)})).length`;
const TODAY = `(() => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-"); })()`;

// The phone has them in the sheet of the one download button (rules_global.phone_download, 24 Dec 2026; before they were on
// the line under the title, 48px); wide beside the title (rules_global.wide_v2 F, 23 Dec 2026).
function checkButtons({ buttons, sideways, inSheet, atRight, inHeader }, width, at) {
  assert.deepEqual([sideways, inSheet, atRight, width !== 1280 || inHeader, buttons.map(({ text }) => text)], [false, width !== 1280, true, true, ["Excel", "CSV"]], at);
  for (const { text, size, height, over, out, reached, width: wide, top } of buttons) {
    assert.deepEqual([size, height, over, out, reached, top], ["17px", 56, false, false, true, buttons[0].top], `${at}: ${text}`);
    if (width === 1280) assert.ok(wide <= 240, `${at}: ${text} is not stretched (${wide})`);
  }
}
async function tap(app, { x, y }) {
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
}
async function tapForFile(app, index, folder, extension) {
  // Both buttons wait while a file is made (rules_global.file_action_feedback).
  await waitFor(() => app.evaluate(`!document.querySelector("[data-export]:disabled")`), "the buttons ready for a tap");
  // The page may still grow while its cards load: the place of the button once it stands still.
  let last = null;
  const page = await waitFor(async () => {
    const next = await app.evaluate(BUTTONS);
    const still = next && last && next.buttons[index].y === last.buttons[index].y && next.buttons[index].reached;
    last = next;
    return still ? next : null;
  }, "the buttons standing still");
  await app.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder });
  await tap(app, page.buttons[index]);
  const name = await waitFor(() => existsSync(folder) && readdirSync(folder).find((file) => file.endsWith(extension)), `a ${extension} file`);
  return { name, bytes: readFileSync(join(folder, name)) };
}
async function openScreen(app, seed, title, width, height) {
  await app.open(seed, width, height);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "the More details row");
  await app.click(title);
}

const SCREENS = [
  { key: "stock", title: "^Stock$", heading: "Stock", sheet: "How my stock fared", more: ["Stock now"], file: (today) => `How my stock fared ${today} to ${today}`, csv: (today) => new RegExp(`^\\uFEFFShop,Item,Arrived,Quantity,Unit,Sold,Lost,Left,Sales,Profit,Currency\\r\\n[^,]+,Rice,${today},4,Piece,0,0,4,0\\.00,0\\.00,`), cell: ["Quantity", 4] },
  { key: "customers", title: "^Customers and sellers$", heading: "Customers and sellers", sheet: "Money spent", file: (today) => `Money spent ${today} to ${today}`, csv: (today) => new RegExp(`^\\uFEFFDate,Time,Shop,.*\\r\\n${today},\\d\\d:\\d\\d,[^,]+,Transport,,Taxi,15\\.00,`), cell: ["Money spent", 15] }
];

test("Excel and CSV on Stock and on Customers and sellers save a file; too many sales; a salesperson", { skip, timeout: 300_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "export-screens-"));
  try {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      for (const { key, title, heading, sheet, more = [], file, csv, cell } of SCREENS) {
        for (const [width, height] of [[340, 667], [1280, 800]]) {
          const at = `${sheet}, ${width}px`;
          await openScreen(app, "owner", title, width, height);
          if (width !== 1280) await checkDownload(app, heading, at);
          await openDownload(app);
          checkButtons(await waitFor(() => app.evaluate(BUTTONS), `${at}: the buttons`), width, at);
          const today = await app.evaluate(TODAY);
          const plain = await tapForFile(app, 1, join(folder, `${key}-csv-${width}`), ".csv");
          assert.equal(plain.name, `${file(today)}.csv`, at);
          assert.match(plain.bytes.toString("utf8"), csv(today), at);
          const excel = await tapForFile(app, 0, join(folder, `${key}-xlsx-${width}`), ".xlsx");
          assert.equal(excel.name, `${file(today)}.xlsx`, at);
          const book = await readBook(excel.bytes);
          assert.deepEqual(book.worksheets.map(({ name }) => name), [sheet, ...more, "Read me"], at);
          const made = book.getWorksheet(sheet);
          assert.equal(shownIn(made.getCell(5, headingsOf(made, 4).indexOf(cell[0]) + 1)), cell[1], at);
        }
      }

      // Too many sales for one file: the words under the buttons, no file, and the library is not even fetched.
      const none = join(folder, "none");
      await openScreen(app, "many", "^What sells$", 340, 667);
      await openDownload(app);
      await waitFor(() => app.evaluate(BUTTONS), "the buttons of the big shop");
      await app.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: none });
      await app.click("^Excel$");
      const refused = await waitFor(() => app.evaluate(BUTTONS).then((page) => page?.line && page), "the words");
      assert.deepEqual(refused.line, { text: "Too many sales for one file. Choose a shorter period.", size: "17px", over: false, under: true });
      checkButtons(refused, 340, "too many sales");
      assert.equal(await app.evaluate(LIBRARY_LOADS), 0, "the library is not fetched");

      // A salesperson has no way to the two screens, so none to the buttons.
      const ways = `[...document.querySelectorAll("button, a[href]")].filter((el) => el.offsetParent && /^(Money|My money|More details|Stock|Customers and sellers)$/.test(el.textContent.trim())).length`;
      for (const [width, height] of [[340, 667], [1280, 800]]) {
        const found = {};
        for (const role of ["owner", "salesperson"]) {
          await app.open(role, width, height);
          await app.toSell();
          await sleep(500);
          found[role] = await app.evaluate(ways);
        }
        assert.ok(found.owner > 0, `control: an owner has a way at ${width}px`);
        assert.equal(found.salesperson, 0, `a salesperson at ${width}px`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-download], [data-export-buttons], [data-more-details-row]")`), false, `a salesperson at ${width}px`);
      }
      const files = Object.fromEntries(readdirSync(folder).map((name) => [name, readdirSync(join(folder, name)).length]));
      assert.deepEqual(files, Object.fromEntries(["customers-csv", "customers-xlsx", "stock-csv", "stock-xlsx"].flatMap((name) => [[`${name}-1280`, 1], [`${name}-340`, 1]])), "one file for each tap");
    });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
