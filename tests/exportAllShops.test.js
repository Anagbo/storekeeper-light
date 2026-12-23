import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { createShopDatabase, shopDatabaseName } from "../src/db/db.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { shelfValue } from "../src/utils/shelfValue.js";
import { product, sale, saleLine, stockEvent } from "./helpers/builders.js";
import { fileControls } from "./helpers/exportApp.js";
import { allTexts, headingsOf, readBook, shownIn } from "./helpers/exportSample.js";
import { walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { chooseShop } from "./helpers/shopDropdown.js";

// Excel and CSV at the bottom of My money, All shops only (rules_global.export_standard, DAILY SUMMARY BUILD DECISIONS),
// on the real PosApp. The clock stands at Saturday 19 December 2026. In real Edge: tests/exportEdge.test.js.
const NOW = new Date("2026-12-19T10:15:30").getTime();
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const at = (day, hour = 9) => new Date(2026, 11, day, hour).getTime();
let m;
let ids;
let app;
let files;

beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  files = [];
  mock.method(URL, "createObjectURL", (blob) => { files.push({ blob }); return "blob:test"; });
  mock.method(URL, "revokeObjectURL", () => {});
  globalThis.document = {
    visibilityState: "visible", addEventListener() {}, removeEventListener() {}, body: { appendChild() {} },
    createElement: () => ({ style: {}, remove() {}, click() { files.at(-1).name = this.download; } })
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

async function using(shopId, use) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    return await use(database);
  } finally {
    database.close();
  }
}
const spent = (id, day, category, amountPesewas) => ({ id, type: "expense", category, amountPesewas, paidAmountPesewas: amountPesewas, payment_method: "cash", createdAt: at(day, 11) });

// Kejetia (open): goods with a cost on one day, without on another, more than one half with: blended. Adum: under one
// half: cash-based. Lagos: another currency. Old local: parked. "=Gone": in the list, its data not on this phone.
async function fiveShops() {
  let shopId;
  ({ m, shopId } = await freshShop());
  await m.shops.saveShopName("Kejetia");
  ids = { kejetia: shopId };
  for (const [key, name, more] of [["adum", "Adum"], ["lagos", "Lagos", { country: "NG" }], ["parked", "Old local"], ["gone", "=Gone"]]) ids[key] = (await m.shops.createShop(name, more)).id;
  const rice = product({ name: "Rice", cost_price_pesewas: 333 });
  const beans = product({ name: "Beans" });
  const line = (item, quantity, unitPricePesewas) => saleLine({ productId: item.id, name: item.name, quantity, unitPricePesewas }, { saved: true });
  const sold = (id, day, lines, more) => sale({ id, createdAt: at(day), amountPesewas: lines.reduce((sum, { total_amount }) => sum + total_amount, 0), items: lines, ...more });
  const fill = (id, transactions) => using(id, async (database) => {
    await database.products.bulkPut([rice, beans]);
    await database.transactions.bulkPut(transactions);
  });
  await fill(ids.kejetia, [
    sold("k1", 14, [line(rice, 7, 1_001)]), sold("k2", 16, [line(beans, 3, 707)], { paymentType: "momo" }),
    sold("k3", 18, [line(rice, 1, 1_001), line(beans, 1, 11)]), spent("k4", 17, "transport", 250), sold("k-old", 13, [line(rice, 9, 1_001)])
  ]);
  await fill(ids.adum, [sold("a1", 15, [line(rice, 1, 900)]), sold("a2", 15, [line(beans, 4, 800)]), sold("a3", 19, [line(beans, 1, 650)]), spent("a4", 16, "stock", 1_200)]);
  await fill(ids.lagos, [sold("l1", 15, [line(beans, 1, 77_700)])]);
  await fill(ids.parked, [sold("p1", 15, [line(beans, 1, 88_800)])]);
  await m.shops.parkShop(ids.parked);
  await Dexie.delete(shopDatabaseName(ids.gone));
}

// The owner is signed in, with no network: the parked shop is listed, and a shop only the server knows.
async function signedIn() {
  m.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  await m.appDb.meta.put({ key: "auth", refreshToken: "test", userId: "u-1", role: "owner", shopIds: [ids.kejetia], shops: [{ id: ids.kejetia, name: "Kejetia" }, { id: "0190aaaa-0000-7000-8000-000000000001", name: "Takoradi" }] });
  await m.loadAuth();
}

const button = (format) => [...walk(app.view.tree)].find((node) => node.type === "button" && node.props["data-export"] === format);
async function openMyMoney({ without = [], width, kind = "week" } = {}) {
  app = await openAs(m, ids.kejetia, "owner", { width });
  const capabilities = ALL.filter((name) => !without.includes(name));
  await m.rememberShopAccounts(Object.values(ids), { userId: "u-1", role: "owner", capabilities, planCapabilities: capabilities, limits: {}, planId: "any" }, { replace: true });
  await goTo(app, "MyMoney", { moneyChoice: { kind } });
}
async function chooseAll() {
  chooseShop(app.view, "all");
  await app.settle();
}
async function save(format) {
  await button(format).props.onClick();
  await app.settle();
  return files.at(-1);
}

// Every table of every shop on this phone, and the list of shops.
async function everything() {
  const shops = {};
  for (const id of Object.values(ids)) {
    if (await Dexie.exists(shopDatabaseName(id))) shops[id] = await using(id, async (database) => Object.fromEntries(await Promise.all(database.tables.map(async (table) => [table.name, await table.toArray()]))));
  }
  return { list: await m.appDb.shops.toArray(), shops };
}

for (const width of [undefined, 1280]) {
  test(`${width ? "wide: the buttons are beside the title" : "phone: the buttons are the last"} of My money while All shops is chosen, and only then`, async () => {
    await fiveShops();
    await openMyMoney({ width });
    assert.equal(button("xlsx"), undefined, "the open shop's page");
    await chooseAll();
    assert.deepEqual(fileControls(app.view.tree, Boolean(width)), ["Excel", "CSV"]);
    chooseShop(app.view, ids.kejetia);
    await app.settle();
    assert.equal(button("xlsx"), undefined, "the open shop's page again");
  });
}

test("the shops of the total and only those, each with its own My money figures; the others named in Read me; nothing written", async () => {
  await fiveShops();
  await signedIn();
  await openMyMoney();
  await chooseAll();
  const before = await everything();
  const opened = [];
  const openDatabase = indexedDB.open;
  mock.method(indexedDB, "open", function open(name, ...rest) { opened.push(name); return openDatabase.call(this, name, ...rest); });
  await app.settle();
  assert.deepEqual(opened, [], "no shop is read before a tap");
  const xlsx = await save("xlsx");
  // Dexie looks whether a database is there by opening it, then it is opened to be read: twice in a row.
  assert.deepEqual(opened.filter((name, index) => name !== opened[index - 1]), [ids.adum, ids.lagos, ids.gone].map(shopDatabaseName), "one shop after the other");
  const csv = await save("csv");
  indexedDB.open.mock.restore();
  assert.deepEqual(await everything(), before, "nothing is written to any shop or to the list");

  assert.deepEqual([xlsx.name, csv.name], ["xlsx", "csv"].map((type) => `Daily summary 2026-12-14 to 2026-12-19.${type}`));
  const book = await readBook(await xlsx.blob.arrayBuffer());
  const byShop = book.getWorksheet("By shop");
  const headerRow = [3, 4].find((row) => byShop.getCell(row, 1).value === "Shop");
  const names = headingsOf(byShop, headerRow);
  const figures = (row) => Object.fromEntries(names.map((name, index) => [name, shownIn(byShop.getCell(row, index + 1))]));
  const shown = [1, 2, 3].map((offset) => figures(headerRow + offset));
  assert.deepEqual(shown.map(({ Shop }) => Shop), ["Kejetia", "Adum", "All shops"]);

  const period = buildMyMoneyPeriod("week", new Date(NOW));
  const methods = [];
  const sums = { Sales: 0, "Given on credit": 0, "Debts paid": 0, "Money spent": 0, "Estimated profit": 0 };
  for (const [index, id] of [ids.kejetia, ids.adum].entries()) {
    const { summary, estimatedProfit } = await using(id, (database) => loadMyMoneyReport({ period, now: new Date(NOW), database }));
    const own = { Sales: summary.sales, "Given on credit": summary.givenOnCredit, "Debts paid": summary.collectedIn, "Money spent": summary.moneySpent, "Estimated profit": estimatedProfit.amount };
    for (const [name, pesewas] of Object.entries(own)) {
      assert.equal(Math.round(shown[index][name] * 100), pesewas, `${shown[index].Shop}: ${name}`);
      sums[name] += pesewas;
    }
    methods.push(estimatedProfit.method);
  }
  assert.deepEqual(methods, ["blended", "cash"], "each shop by its own method");
  for (const [name, pesewas] of Object.entries(sums)) assert.equal(Math.round(shown[2][name] * 100), pesewas, `All shops: ${name}`);

  const readMe = book.getWorksheet("Read me");
  const lines = Array.from({ length: readMe.rowCount }, (_, index) => [1, 2].map((column) => readMe.getCell(index + 1, column).value));
  const reasons = Object.fromEntries(lines);
  assert.deepEqual([reasons.Lagos, reasons["Old local"], reasons["'=Gone"], reasons.Takoradi], ["Different currency", "Only on this phone", "Not on this phone", "Not on this phone"]);
  assert.equal(reasons.Kejetia, "Not updated yet", "a shop in the file has how fresh it is instead");

  const rows = (await csv.blob.text()).trimEnd().split("\r\n").slice(1);
  assert.equal(rows.length, 6 * 2, "six days up to today, two shops");
  assert.deepEqual([...new Set(rows.map((row) => row.split(",")[1]))], ["Kejetia", "Adum"]);
});

// Counted goods in the shops: Kejetia has more rice than Adum, at two costs; the beans of Adum have no cost and were sold
// below zero in Kejetia. Kejetia was updated today, Adum yesterday and not wholly, Lagos never.
async function withStock() {
  await fiveShops();
  const arrived = { kejetia: [["Rice", 20, 300], ["Rice", 10, 345], ["Beans", 2, null]], adum: [["Rice", 5, 280], ["Beans", 9, null]], lagos: [["Rice", 99, 100]] };
  const updated = { kejetia: { lastPullAt: at(19, 8) }, adum: { lastPullAt: at(18, 17), pullPending: true } };
  for (const [key, lines] of Object.entries(arrived)) {
    await using(ids[key], async (database) => {
      const items = await database.products.toArray();
      await database.products.bulkPut(items.map((item) => ({ ...item, trackStock: true, category: "Food" })));
      await database.stockEvents.bulkPut(lines.map(([name, quantity, unitCostPesewas], index) => stockEvent({ productId: items.find((item) => item.name === name).id, quantity, unitCostPesewas, createdAt: at(1) + index })));
      if (updated[key]) await database.syncState.put({ key: "sync", ...updated[key] });
    });
  }
}
const tableOf = (sheet) => {
  const names = headingsOf(sheet, 4);
  const rows = [];
  for (let row = 5; sheet.getCell(row, 2).value; row += 1) rows.push(Object.fromEntries(names.map((name, index) => [name, shownIn(sheet.getCell(row, index + 1))])));
  return rows;
};
const readMeOf = (book) => {
  const sheet = book.getWorksheet("Read me");
  return Array.from({ length: sheet.rowCount }, (_, index) => [1, 2].map((column) => sheet.getCell(index + 1, column).value));
};

// Dexie looks at the design of every table in one transaction when it opens a database; no record is read in it.
const isOpening = (database, stores) => [...stores].length === database.objectStoreNames.length;

test("Stock now: the items of the shops of the total, each shop tied to its own Money on your shelf; read only for the Excel file, one shop at a time", async () => {
  await withStock();
  await openMyMoney();
  // Every transaction that touches the stock of a shop from here on.
  const reads = new Set();
  const objectStore = IDBTransaction.prototype.objectStore;
  mock.method(IDBTransaction.prototype, "objectStore", function storeOf(name) {
    if (name === "stockEvents" && !isOpening(this.db, this.objectStoreNames)) reads.add(this);
    return objectStore.call(this, name);
  });
  await chooseAll();
  await save("csv");
  assert.equal(reads.size, 0, "no stock is read by the page or for the CSV");
  const before = await everything();
  reads.clear();
  const xlsx = await save("xlsx");
  assert.deepEqual([...reads].map(({ db, mode }) => [db.name, mode]), [ids.kejetia, ids.adum, ids.lagos].map((id) => [shopDatabaseName(id), "readonly"]), "each shop once, in turn");
  IDBTransaction.prototype.objectStore.mock.restore();
  assert.deepEqual(await everything(), before, "nothing is written");

  const book = await readBook(await xlsx.blob.arrayBuffer());
  assert.deepEqual(book.worksheets.map(({ name }) => name), ["Daily summary", "By shop", "Money spent", "Stock now", "Read me"]);
  const sheet = book.getWorksheet("Stock now");
  const rows = tableOf(sheet);
  assert.deepEqual(rows.map((row) => [row.Shop, row.Item, row["In stock"]]), [["Kejetia", "Beans", -2], ["Kejetia", "Rice", 13], ["Adum", "Beans", 4], ["Adum", "Rice", 4]]);
  assert.equal(sheet.getCell("A2").value, "19 Dec 2026  ·  2 shops  ·  4 items", "today, not the week");
  for (const [name, id] of [["Kejetia", ids.kejetia], ["Adum", ids.adum]]) {
    const { totalPesewas } = await using(id, async (database) => shelfValue(await loadStockBatches({ withCost: true, now: NOW }, database), new Map((await database.products.toArray()).map((item) => [item.id, item.name]))));
    const inFile = rows.filter(({ Shop }) => Shop === name).reduce((sum, row) => sum + Math.round((row["Value at cost"] === "–" ? 0 : row["Value at cost"]) * 100), 0);
    assert.ok(inFile > 0);
    assert.equal(BigInt(inFile), totalPesewas, name);
  }

  const lines = readMeOf(book);
  const from = lines.findIndex(([name]) => name === "Stock now");
  // sweep_30b point 43 (23 Dec 2026): no comma between a date and its time, as on My money (freshTime).
  assert.deepEqual(lines.slice(from + 1, from + 4), [["Kejetia", "Updated 08:00"], ["Adum", "Partly updated 18/12/2026 17:00"], ["Lagos", "Different currency"]]);
});

test("Stock now: a shop whose stock cannot be read is in no sheet and named with its reason; without profit no cost", async () => {
  await withStock();
  await m.preferences.setPreference("showEstimatedProfit", false);
  await openMyMoney();
  await chooseAll();
  const objectStore = IDBTransaction.prototype.objectStore;
  let refused = 0;
  mock.method(IDBTransaction.prototype, "objectStore", function storeOf(name) {
    if (name === "stockEvents" && this.db.name === shopDatabaseName(ids.adum) && !isOpening(this.db, this.objectStoreNames)) {
      refused += 1;
      throw new Error("test: the stock cannot be read");
    }
    return objectStore.call(this, name);
  });
  const xlsx = await save("xlsx");
  IDBTransaction.prototype.objectStore.mock.restore();
  assert.ok(refused > 0, "only the stock was refused");
  const book = await readBook(await xlsx.blob.arrayBuffer());
  for (const name of ["Daily summary", "Money spent", "Stock now"]) assert.ok(![...allTexts({ worksheets: [book.getWorksheet(name)] })].includes("Adum"), name);
  assert.deepEqual([...new Set(tableOf(book.getWorksheet("Stock now")).map(({ Shop }) => Shop))], ["Kejetia"]);
  assert.equal(Object.fromEntries(readMeOf(book)).Adum, "Could not update");
  assert.doesNotMatch([...allTexts(book)].join("\n"), /cost|profit/i);
});

test("Show estimated profit of the open shop decides for All shops, as on the screen; without view_reports no buttons", async () => {
  await fiveShops();
  await m.preferences.setPreference("showEstimatedProfit", false);
  await openMyMoney();
  await chooseAll();
  const book = await readBook(await (await save("xlsx")).blob.arrayBuffer());
  assert.doesNotMatch([...allTexts(book)].join("\n"), /profit/i);
  app.unmount();
  app.restoreConsole();
  await openMyMoney({ without: ["view_reports"] });
  if ([...walk(app.view.tree)].some((node) => node.props?.["data-shop-dropdown"] !== undefined)) await chooseAll();
  assert.equal(button("xlsx"), undefined);
});

test("a shop that cannot be read is named with its reason and the others are in the file; no shop at all: the words, no file", async () => {
  await fiveShops();
  await openMyMoney();
  await chooseAll();
  const openDatabase = indexedDB.open;
  mock.method(indexedDB, "open", function open(name, ...rest) {
    if (name === shopDatabaseName(ids.adum)) throw new Error("test: cannot be opened");
    return openDatabase.call(this, name, ...rest);
  });
  const book = await readBook(await (await save("xlsx")).blob.arrayBuffer());
  indexedDB.open.mock.restore();
  assert.equal(book.getWorksheet("By shop"), undefined, "one shop left");
  const texts = [...allTexts(book)];
  assert.ok(texts.includes("Could not update"), "the reason words of the row");

  const transaction = m.db.transaction;
  m.db.transaction = () => Promise.reject(new Error("test: the read failed"));
  try {
    await save("csv");
  } finally {
    m.db.transaction = transaction;
  }
  assert.equal(files.length, 1, "no second file");
  assert.match(app.text(), /Could not load this\. Try again\./);
});
