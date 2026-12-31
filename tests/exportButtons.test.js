import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { fileButton, fileControls } from "./helpers/exportApp.js";
import { allTexts, fillOf, headingsOf, readBook, shownIn } from "./helpers/exportSample.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// Excel and CSV at the top of What sells, on the real PosApp: the Daily summary of the period the screen shows.
// The clock stands at Saturday 19 December 2026. How they look, and a real download: tests/exportEdge.test.js.
const NOW = new Date("2026-12-19T10:15:30").getTime();
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const DAYS = { kind: "custom", custom: { from: "2026-12-17", to: "2026-12-18" } };
let m;
let shopId;
let app;
let files;
let released;

beforeEach(async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  ({ m, shopId } = await freshShop());
  files = [];
  released = [];
  const blobs = new Map();
  mock.method(URL, "createObjectURL", (blob) => { blobs.set(`blob:${blobs.size}`, blob); return `blob:${blobs.size - 1}`; });
  mock.method(URL, "revokeObjectURL", (url) => { released.push(url); });
  globalThis.document = {
    visibilityState: "visible", addEventListener() {}, removeEventListener() {}, body: { appendChild() {} },
    createElement: () => ({ style: {}, remove() {}, click() { files.push({ name: this.download, url: this.href, blob: blobs.get(this.href) }); } })
  };
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  delete globalThis.document;
  mock.restoreAll();
  mock.timers.reset();
});

const at = (text) => new Date(text).getTime();
async function shop() {
  await m.shops.saveShopName("=Kejetia");
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 1_000, costPricePesewas: 600 });
  await m.sales.recordCashSale({ amountPesewas: 2_000, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 2_000, unit: "piece", unitPricePesewas: 1_000 }], attemptId: "a", now: at("2026-12-18T09:00:00") });
  await m.sales.recordCashSale({ amountPesewas: 700, cashReceivedPesewas: 300, momoReceivedPesewas: 400, attemptId: "b", now: at("2026-12-17T09:00:00") });
  await m.sales.recordCashSale({ amountPesewas: 9_900, attemptId: "outside", now: at("2026-12-16T09:00:00") });
}
async function open({ without = [], width, choice = DAYS } = {}) {
  app = await openAs(m, shopId, "owner", { width });
  const capabilities = ALL.filter((name) => !without.includes(name));
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities, planCapabilities: capabilities, limits: {}, planId: "any" }, { replace: true });
  await goTo(app, "WhatSells", { moneyChoice: choice });
}
const button = (format) => fileButton(app, format);
async function save(format) {
  const done = button(format).props.onClick();
  app.view.rerender();
  const while_ = [button(format).props.disabled, textOf(button(format)), button(format === "csv" ? "xlsx" : "csv").props.disabled];
  await done;
  await app.settle();
  return while_;
}

for (const width of [undefined, 1280]) {
  test(`${width ? "wide" : "phone"}: CSV: the days the screen shows, and the button waits while the file is made`, async () => {
    await shop();
    await open({ width });
    assert.deepEqual(fileControls(app.view.tree, Boolean(width)), width ? ["Excel", "CSV"] : ["Download"], "the phone: one button, no Excel or CSV on the page (rules_global.phone_download); on wide beside the title (rules_global.wide_v2 F)");
    assert.deepEqual(await save("csv"), [true, "CSV", true], "both wait (rules_global.file_action_feedback)");
    assert.equal(button("csv").props.disabled, false);
    assert.deepEqual(files.map(({ name, blob }) => [name, blob.type]), [["Daily summary 2026-12-17 to 2026-12-18.csv", "text/csv;charset=utf-8"]]);
    const bytes = new Uint8Array(await files[0].blob.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xEF, 0xBB, 0xBF], "a UTF-8 BOM");
    assert.equal(new TextDecoder().decode(bytes), [
      "Date,Shop,Sales,Cash,MoMo,Given on credit,Debts paid,Returned,Money spent,Estimated profit,Profit counted on,Number of sales,Currency",
      // 20.00 of the 27.00 has a cost: the 7.00 takes the period's margin, 8.00 / 20.00.
      "2026-12-17,'=Kejetia,7.00,3.00,4.00,0.00,0.00,0.00,0.00,2.80,0,1,GHS",
      "2026-12-18,'=Kejetia,20.00,20.00,0.00,0.00,0.00,0.00,0.00,8.00,100,1,GHS",
      ""
    ].join("\r\n"));
    assert.deepEqual(released, [files[0].url], "the address of the file is given back");
  });
}

test("Excel: the same days in a workbook, in the look of a shop that chose none", async () => {
  await shop();
  await open();
  assert.deepEqual(await save("xlsx"), [true, "Excel", true]);
  assert.deepEqual(files.map(({ name }) => name), ["Daily summary 2026-12-17 to 2026-12-18.xlsx"]);
  const sheet = (await readBook(await files[0].blob.arrayBuffer())).getWorksheet("Daily summary");
  assert.deepEqual([sheet.getCell("C5").value, shownIn(sheet.getCell("D5")), shownIn(sheet.getCell("D6")), shownIn(sheet.getCell("D7"))], ["'=Kejetia", 7, 20, 27]);
  assert.equal(fillOf(sheet.getCell("A4")), "F2F2F2");
  assert.equal(released.length, 1);
});

test("This week and This month end today: no row, no title and no name with a day still to come", async () => {
  await shop();
  // A phone whose clock was wrong: a sale of tomorrow.
  await m.sales.recordCashSale({ amountPesewas: 5_500, attemptId: "tomorrow", now: at("2026-12-20T09:00:00") });
  for (const [kind, first, rows] of [["week", "14", 6], ["month", "01", 19], ["day", "19", 1]]) {
    await open({ choice: { kind } });
    await save("csv");
    await save("xlsx");
    const [csv, xlsx] = files.slice(-2);
    assert.deepEqual([csv.name, xlsx.name], ["csv", "xlsx"].map((type) => `Daily summary 2026-12-${first} to 2026-12-19.${type}`));
    const days = (await csv.blob.text()).trimEnd().split("\r\n").slice(1).map((line) => line.slice(0, 10));
    assert.deepEqual([days.length, days[0], days.at(-1)], [rows, `2026-12-${first}`, "2026-12-19"], kind);
    const sheet = (await readBook(await xlsx.blob.arrayBuffer())).getWorksheet("Daily summary");
    assert.match(sheet.getCell("A2").value, kind === "day" ? /^19 Dec 2026 {2}·/ : /^\d+ Dec 2026 to 19 Dec 2026 {2}·/);
    assert.equal(sheet.getCell(5 + rows, 1).value, "Total", kind);
    app.unmount();
    app.restoreConsole();
  }
  app = null;
});

test("Excel: in the look the shop chose; in a plan without the choice, in the build's look", async () => {
  await m.db.shop.update(shopId, { exportLook: "ocean" });
  for (const [without, header] of [[[], "0284C7"], [["choose_export_look"], "F2F2F2"]]) {
    await open({ without });
    await save("xlsx");
    const sheet = (await readBook(await files.at(-1).blob.arrayBuffer())).getWorksheet("Daily summary");
    assert.equal(fillOf(sheet.getCell("A4")), header);
    app.unmount();
    app.restoreConsole();
  }
});

for (const [why, without, showProfit] of [["without view_profit", ["view_profit"], true], ["with Show estimated profit switched off", [], false]]) {
  test(`${why} the word profit is nowhere in the files; a shop with no name is My shop`, async () => {
    await m.preferences.setPreference("showEstimatedProfit", showProfit);
    await open({ without });
    await save("xlsx");
    await save("csv");
    const book = await readBook(await files[0].blob.arrayBuffer());
    const sheet = book.getWorksheet("Daily summary");
    const headings = ["Date", "Day", "Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Returned", "Money spent", "Number of sales", "Currency"];
    assert.deepEqual(headingsOf(sheet, 4), headings);
    assert.equal(sheet.getCell("C5").value, "My shop");
    const csv = await files[1].blob.text();
    assert.equal(csv.split("\r\n")[0].replace("\uFEFF", ""), headings.filter((heading) => heading !== "Day").join(","), "no Day in the CSV");
    assert.doesNotMatch([...allTexts(book), csv].join("\n"), /profit/i);
    assert.deepEqual(sheet.conditionalFormattings, []);
  });
}

test("Hide amounts does not change the file", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  await save("csv");
  assert.match(await files[0].blob.text(), /'=Kejetia,20\.00,20\.00,0\.00,0\.00,0\.00,0\.00,0\.00,8\.00,100,1,GHS/);
});

test("a file that cannot be made: the words, no file, and the next tap works", async () => {
  await shop();
  await open();
  const transaction = m.db.transaction;
  m.db.transaction = () => Promise.reject(new Error("test: the read failed"));
  try {
    await save("csv");
  } finally {
    m.db.transaction = transaction;
  }
  assert.deepEqual(files, []);
  assert.deepEqual(released, []);
  assert.match(app.text(), /Could not load this\. Try again\./);
  assert.equal(button("csv").props.disabled, false);
  await save("csv");
  assert.equal(files.length, 1);
  assert.doesNotMatch(app.text(), /Could not load this/);
});

test("phone: the Download sheet holds Excel and CSV and closes; a file that fails after that opens it again", async () => {
  await shop();
  await open();
  const sheet = () => [...walk(app.view.tree)].find((node) => node.props?.["data-download-sheet"] !== undefined);
  assert.equal(sheet(), undefined);
  assert.equal(button("xlsx").props["data-export"], "xlsx");
  assert.equal(textOf(sheet()), "DownloadExcelCSV");
  const close = () => [...walk(sheet())].find((node) => node.props?.["aria-label"] === "Close").props.onClick();
  const transaction = m.db.transaction;
  m.db.transaction = () => Promise.reject(new Error("test: the read failed"));
  try {
    const done = button("csv").props.onClick();
    close();
    app.view.rerender();
    assert.equal(sheet(), undefined);
    await done;
    await app.settle();
  } finally {
    m.db.transaction = transaction;
  }
  assert.match(textOf(sheet()), /Could not load this\. Try again\./);
  close();
  app.view.rerender();
  assert.equal(sheet(), undefined);
});

test("a salesperson, and an owner without view_reports, never see the buttons", async () => {
  for (const role of ["owner", "salesperson"]) {
    app = await openAs(m, shopId, role);
    if (role === "owner") await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities: ALL.filter((name) => name !== "view_reports"), limits: {}, planId: "any" }, { replace: true });
    await goTo(app, "WhatSells", { moneyChoice: DAYS });
    assert.equal(button("xlsx"), undefined, role);
    assert.equal(button("csv"), undefined, role);
    app.unmount();
    app.restoreConsole();
  }
});
