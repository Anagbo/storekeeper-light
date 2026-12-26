import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDownload, openDownload } from "./helpers/downloadButton.js";
import { browser, EXCEL_FILE, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { fillOf, readBook, shownIn } from "./helpers/exportSample.js";
import { ENV } from "./helpers/lookChecks.js";

// The export in real Edge: Excel and CSV at the top of What sells, and of My money under All shops, at 340px and
// 1280px, a tap that puts a file on the disk, and the Excel look row of Settings at 340px, closed, open and locked.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const NO_LOOKS = ALL.filter((name) => !["choose_palette", "choose_export_look"].includes(name));

const seed = (capabilities) => `
  const shopId = await openFreshShop();
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(capabilities)}, planCapabilities: ${JSON.stringify(capabilities)}, limits: {}, planId: "any" }, { replace: true });
  await createProduct({ name: "Rice", pricePesewas: 500 });
  await db.shop.update(shopId, { exportLook: "ocean" });
  await recordCashSale({ amountPesewas: 1250, attemptId: "edge-export" });`;

// The same owner with a second shop on this phone, 98.75 sold there.
const TWO_SHOPS = `${seed(ALL)}
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum Central Market Provisions and Cosmetics shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(ALL)}, planCapabilities: ${JSON.stringify(ALL)}, limits: {}, planId: "any" }, { replace: true });
  const { createShopDatabase } = await import("./src/db/db.js");
  const adum = createShopDatabase(other.id);
  await adum.open();
  await adum.transactions.put({ id: "0190aaaa-0000-7000-8000-0000000000a1", type: "sale", amountPesewas: 9875, total_amount: 9875, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: 9875, momoReceivedPesewas: 0, items_json: "[]", createdAt: Date.now(), updatedAt: Date.now() });
  adum.close();`;

// What sticks out of `box`, and what is too small to read, inside an element.
const PARTS = `
  const parts = [...root.querySelectorAll("*")].filter((el) => el.getClientRects().length);
  const inside = box.getBoundingClientRect();
  const found = {
    sideways: document.documentElement.scrollWidth > innerWidth,
    out: parts.filter((el) => { const r = el.getBoundingClientRect(); return r.left < inside.left - 0.5 || r.right > inside.right + 0.5; }).length,
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: parts.filter((el) => !el.closest(".text-helper") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 17).map((el) => el.textContent)
  };`;
const GOOD = { sideways: false, out: 0, small: [] };

const BUTTONS = `(() => {
  const root = document.querySelector("[data-export-buttons]");
  if (!root || document.fonts.status !== "loaded") return null;
  root.scrollIntoView({ block: "center" });
  const box = document.querySelector("main");
  ${PARTS}
  const buttons = [...root.querySelectorAll("button")].map((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return { text: el.textContent, size: getComputedStyle(el).fontSize, height: r.height, width: r.width, top: r.top, x, y, over: el.scrollWidth > el.clientWidth, reached: el.contains(document.elementFromPoint(x, y)) };
  });
  return { found, buttons, inHeader: !!root.closest("[data-header-right]"), inSheet: !!root.closest("[data-download-sheet]") };
})()`;
// The phone: in the sheet of the download button (rules_global.phone_download, 24 Dec 2026; before, the line under the
// title and 48px). Wide: beside the title.
function checkButtons({ found, buttons, inHeader, inSheet }, width, at) {
  assert.deepEqual(found, GOOD, at);
  assert.deepEqual([inSheet, inHeader], [width !== 1280, true], `${at}: in the sheet; wide beside the title`);
  assert.deepEqual(buttons.map(({ text }) => text), ["Excel", "CSV"], at);
  for (const { text, size, height: tall, over, reached, width: wide, top } of buttons) {
    assert.deepEqual([size, tall, over, reached, top], ["17px", 56, false, true, buttons[0].top], `${at}: ${text}`);
    // 120px each beside the title on wide.
    if (width === 1280) assert.ok(wide <= 240, `${at}: ${text} is not stretched (${wide})`);
  }
}
const TODAY = `(() => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-"); })()`;
const LIBRARY_LOADS = `performance.getEntriesByType("resource").filter(({ name }) => name.endsWith(${JSON.stringify(EXCEL_FILE)})).length`;

const ROW = `(() => {
  const root = document.querySelector("[data-export-look-row]");
  if (!root) return null;
  root.scrollIntoView({ block: "center" });
  const box = root.closest("section");
  ${PARTS}
  const button = root.querySelector("[data-export-look-dropdown]");
  return {
    found, disabled: button.disabled, text: root.innerText.replace(/\\s+/g, " ").trim(),
    low: [...root.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().height < 48).map((el) => el.textContent),
    options: [...root.querySelectorAll("[data-export-look-option]")].map((el) => el.textContent)
  };
})()`;

async function tap(app, { x, y }) {
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
}

// A tap whose file goes to a folder of its own: the finished file, read. The folders are looked at again at the end.
async function tapForFile(app, button, folder, extension) {
  // Both buttons wait while a file is made (rules_global.file_action_feedback).
  await waitFor(() => app.evaluate(`!document.querySelector("[data-export]:disabled")`), "the buttons ready for a tap");
  await app.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder });
  await tap(app, button);
  const name = await waitFor(() => existsSync(folder) && readdirSync(folder).find((file) => file.endsWith(extension)), `a ${extension} file`);
  return { name, bytes: readFileSync(join(folder, name)) };
}

test("Excel and CSV on What sells save a file; the Excel look row", { skip, timeout: 300_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "export-edge-"));
  try {
    await withEdgeApp({ seeds: { owner: seed(ALL), locked: seed(NO_LOOKS), twoShops: TWO_SHOPS }, env: ENV }, async (app) => {
      // A library kept from the first width is not always listed as a load at the second.
      await app.send("Network.enable");
      await app.send("Network.setCacheDisabled", { cacheDisabled: true });
      for (const [width, height] of [[340, 667], [1280, 800]]) {
        const at = `${width}px`;
        await app.open("owner", width, height);
        await app.tab("Money");
        await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), `${at}: the More details row`);
        await app.click("^What sells$");
        if (width !== 1280) await checkDownload(app, "What sells", at);
        await openDownload(app);
        const page = await waitFor(() => app.evaluate(BUTTONS), `${at}: the buttons`);
        checkButtons(page, width, at);
        const { buttons } = page;
        const today = await app.evaluate(TODAY);

        const csv = await tapForFile(app, buttons[1], join(folder, `csv-${width}`), ".csv");
        assert.equal(csv.name, `Daily summary ${today} to ${today}.csv`, at);
        assert.match(csv.bytes.toString("utf8"), new RegExp(`^\\uFEFFDate,Shop,Sales,.*\\r\\n${today},[^,]+,12\\.50,`), at);
        assert.equal(await app.evaluate(LIBRARY_LOADS), 0, `${at}: the library is not fetched before Excel is tapped`);

        const [excel] = (await waitFor(() => app.evaluate(BUTTONS), `${at}: the buttons again`)).buttons;
        const book = await tapForFile(app, excel, join(folder, `xlsx-${width}`), ".xlsx");
        assert.equal(book.name, `Daily summary ${today} to ${today}.xlsx`, at);
        assert.equal(await app.evaluate(LIBRARY_LOADS), 1, `${at}: fetched by the tap`);
        const sheet = (await readBook(book.bytes)).getWorksheet("Daily summary");
        assert.deepEqual([shownIn(sheet.getCell("D5")), fillOf(sheet.getCell("A4"))], [12.5, "0284C7"], `${at}: the sale, in the shop's look`);
      }

      const settings = async (name) => {
        await app.open(name, 340, 667);
        await app.menuRow("Settings");
        return waitFor(() => app.evaluate(ROW), `${name}: the Excel look row`);
      };
      assert.deepEqual(await settings("owner"), { found: GOOD, disabled: false, text: "Excel look The colours of the Excel files you download. Ocean", low: [], options: [] }, "closed");
      await app.evaluate(`(document.querySelector("[data-export-look-dropdown]").click(), true)`);
      const open = await waitFor(async () => { const row = await app.evaluate(ROW); return row.options.length ? row : null; }, "the open list");
      assert.deepEqual([open.found, open.low, open.options], [GOOD, [], ["Green", "Ocean", "Sunset", "Berry", "Slate", "Sand", "Charcoal", "Plain"]], "open");
      // ENV has subscriptions on, so the locked row has My plan too.
      assert.deepEqual(await settings("locked"), { found: GOOD, disabled: true, text: "Excel look The colours of the Excel files you download. Plain Your plan does not include this. My plan", low: [], options: [] }, "locked");

      // My money: the same two buttons, only while All shops is chosen; a file of both shops.
      for (const [width, height] of [[340, 740], [1280, 800]]) {
        const at = `My money, ${width}px`;
        await app.open("twoShops", width, height);
        await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-dropdown]") && !!document.querySelector("[data-card=money-in]")`), `${at}: the open shop`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-download], [data-export-buttons]")`), false, `${at}: no buttons for the open shop`);
        await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
        await app.click("^All shops$");
        if (width !== 1280) await checkDownload(app, "My money", at);
        await openDownload(app);
        const page = await waitFor(() => app.evaluate(BUTTONS), `${at}: the buttons`);
        checkButtons(page, width, at);
        const today = await app.evaluate(TODAY);
        const csv = await tapForFile(app, page.buttons[1], join(folder, `all-csv-${width}`), ".csv");
        assert.equal(csv.name, `Daily summary ${today} to ${today}.csv`, at);
        assert.deepEqual(csv.bytes.toString("utf8").trimEnd().split("\r\n").slice(1).map((line) => line.split(",").slice(0, 3)), [[today, "Kejetia shop", "12.50"], [today, "Adum Central Market Provisions and Cosmetics shop", "98.75"]], at);
        const [excel] = (await waitFor(() => app.evaluate(BUTTONS), `${at}: the buttons again`)).buttons;
        const book = await readBook((await tapForFile(app, excel, join(folder, `all-xlsx-${width}`), ".xlsx")).bytes);
        assert.deepEqual(book.worksheets.map(({ name }) => name), ["Daily summary", "By shop", "Money spent", "Stock now", "Read me"], at);
      }
      const files = Object.fromEntries(readdirSync(folder).map((name) => [name, readdirSync(join(folder, name)).length]));
      assert.deepEqual(files, Object.fromEntries(["all-csv", "all-xlsx", "csv", "xlsx"].flatMap((name) => [[`${name}-1280`, 1], [`${name}-340`, 1]])), "one file for each tap");
    });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
