import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { openPosApp } from "./helpers/posAppHarness.js";
import { loadJsx, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, becomeSellerWithEveryRight, goTo, has } from "./helpers/roleApp.js";
import { saleReversal } from "./helpers/builders.js";

// V2-6 run 3 (rules_global.undo_cash_sale points 6 to 9), the real PosApp with receipts on: Undo on the strip, on
// the wide Sale recorded and in Details, its words, the undone state of every screen, and the row on 24.
const ENTRY = "tests/helpers/roleAppEntry.js";
const ENV = { VITE_ENABLE_POS_RECEIPTS: "true" };
const KOFI = { userId: "c3", name: "Kofi", pinSet: false };
// The salesperson signed in on the shared phone.
const ESI = { userId: "u-1", name: "Esi", pinSet: false };
const FAILED = "Could not undo this sale.";
const OTHER_DAY = "Only today’s sales can be undone.";
const COUNTED = "Stock was counted after this sale.";

let m;
let shopId;
let app;
let answers;

// Each query runs once, and again after reloadQueries() (a change that came from elsewhere, or a screen opened again).
const reloadQueries = () => { answers = new Map(); };
function liveQueries() {
  reloadQueries();
  setLiveQuery((deps, query) => {
    const key = `${query}|${JSON.stringify(deps)}`;
    const cache = answers;
    if (!cache.has(key)) {
      cache.set(key, undefined);
      Promise.resolve(query()).then((value) => cache.set(key, value), () => {});
    }
    return cache.get(key);
  });
}

beforeEach(async () => {
  globalThis.HTMLElement ??= class {};
  m = await loadJsx(ENTRY, ENV);
  await m.shops.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== m.appDb.name) await Dexie.delete(name);
  for (const table of m.appDb.tables) await table.clear();
  m.resetAuthMemory();
  m.resetBrowserBack();
  ({ id: shopId } = await m.shops.startShops());
  await m.preferences.setPreference("posSetupCompleted", true);
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
});

async function open(role = "owner", options = {}) {
  if (role === "sellerWithEveryRight") await becomeSellerWithEveryRight(m, shopId);
  else await becomeRole(m, shopId, role);
  liveQueries();
  app = await openPosApp({ env: ENV, entry: ENTRY, ...options });
  globalThis.__posSaleDraft.reset();
  return app;
}
async function sellEight() {
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Done");
}
const nodes = () => [...walk(app.view.tree)].filter((node) => node.props);
const strip = () => nodes().find((node) => node.props["data-sale-strip"] !== undefined) ?? null;
const undoButton = () => nodes().find((node) => node.type === "button" && node.props["data-sale-undo"] !== undefined) ?? null;
const lastSale = () => globalThis.__posSaleDraft.lastSale();
const reversals = () => m.db.transactions.where("type").equals("income_reversal").toArray();
const theSale = async () => (await m.db.transactions.where("type").equals("sale").toArray()).at(-1);
// A later millisecond: a count at the very moment of the sale is not after it.
const later = () => new Promise((resolve) => setTimeout(resolve, 5));
const view = (id) => goTo(app, "SaleRecorded", { viewSaleId: id, viewFrom: "24" });

function assertUndoneScreen() {
  assert.ok(nodes().some((node) => node.type === "h1" && textOf(node) === "Undone"), "the label");
  assert.doesNotMatch(app.text(), /Sale recorded/);
  assert.equal(undoButton(), null, "no Undo");
  for (const word of [/Send receipt/, /Copy receipt/]) assert.equal(has(app, word), false, `no ${word}`);
}

test("the strip: Undo writes one reversal, the strip goes, Sell is normal with an empty cart", async () => {
  await open();
  await sellEight();
  assert.match(textOf(undoButton()), /^Undo(10|9)s$/, "the ten seconds run");
  assert.equal(undoButton().props.disabled, false);
  await app.tap("Undo");
  const [reversal, ...others] = await reversals();
  assert.equal(others.length, 0);
  assert.equal(reversal.reversalOfTransactionId, (await theSale()).id);
  assert.equal(strip(), null);
  assert.equal(lastSale(), null);
  assert.equal(app.route, "Sell");
  assert.match(app.text(), /Next · ₵0\.00/);
  assert.equal(has(app, /Send receipt/), false);
});

test("the strip: a refused undo says so and keeps the strip with Send receipt", async () => {
  await open();
  await sellEight();
  // The saved sale is older than ten seconds by the time the save reads it.
  const sale = await theSale();
  await m.db.transactions.update(sale.id, { createdAt: sale.createdAt - 11_000 });
  await app.tap("Undo");
  assert.ok(textOf(strip()).includes(FAILED));
  assert.equal(has(app, /Send receipt/), true);
  assert.equal((await reversals()).length, 0);
});

test("no Undo for a salesperson, on the strip and in Details", async () => {
  await open("salesperson");
  await sellEight();
  assert.ok(strip(), "the strip as before");
  assert.equal(undoButton(), null);
  await app.tap("Details");
  assert.match(app.text(), /Sale recorded/);
  assert.equal(undoButton(), null);
  assert.equal(has(app, /Send receipt/), true);
});

test("no Undo for a MoMo sale", async () => {
  await open();
  const sale = await m.sales.recordCashSale({ amountPesewas: 600, cashReceivedPesewas: 0, momoReceivedPesewas: 600, parts: [{ paymentMethod: "momo", amountPesewas: 600, verification: "merchant_confirmed" }] });
  await view(sale.id);
  assert.match(app.text(), /Sale recorded/);
  assert.equal(undoButton(), null);
});

test("Details from the strip: the question first; Back keeps the sale; Undo switches to the undone state and the strip does not come back", async () => {
  await open();
  await sellEight();
  await app.tap("Details");
  assert.equal(textOf(undoButton()).trim(), "Undo", "no countdown in Details");
  await app.tap("Undo");
  assert.match(app.text(), /Undo this sale\?/);
  assert.equal((await reversals()).length, 0, "nothing before the answer");
  await app.tap("Back");
  assert.doesNotMatch(app.text(), /Undo this sale\?/);
  assert.equal((await reversals()).length, 0);
  await app.tap("Undo");
  await app.phoneBack();
  assert.doesNotMatch(app.text(), /Undo this sale\?/, "the phone's back is Back");
  assert.equal(app.route, "SaleRecorded");
  await app.tap("Undo");
  await nodes().find((node) => node.type === "button" && node.props["data-look"] === "leave" && textOf(node) === "Undo").props.onClick();
  await app.settle();
  assert.equal((await reversals()).length, 1);
  assertUndoneScreen();
  assert.equal(lastSale(), null);
  await app.tap("Done");
  assert.equal(app.route, "Sell");
  assert.equal(strip(), null, "no strip to send a receipt from");
});

test("Details is off with its reason line: another day, and counted since", async () => {
  await open();
  const old = await m.sales.recordCashSale({ amountPesewas: 800, now: Date.now() - 86_400_000 });
  await view(old.id);
  assert.equal(undoButton().props.disabled, true);
  assert.ok(app.text().includes(OTHER_DAY));
  assert.equal(has(app, /Send receipt/), true, "the sale itself is as before");

  const bread = await m.products.createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 10_000 } });
  const sale = await m.sales.recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1_000, unit: "piece", unitPricePesewas: 500, total_amount: 500 }] });
  await later();
  await m.stock.recordStockCount({ productId: bread.id, countedQuantityMilli: 9_000 });
  await app.phoneBack();
  await view(sale.id);
  assert.equal(undoButton().props.disabled, true);
  assert.ok(app.text().includes(COUNTED));
  assert.equal(app.text().includes(OTHER_DAY), false);
});

test("a count made while Details is open: the save refuses and the reason shows, not the general line", async () => {
  await open();
  const bread = await m.products.createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 10_000 } });
  const sale = await m.sales.recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1_000, unit: "piece", unitPricePesewas: 500, total_amount: 500 }] });
  await later();
  await view(sale.id);
  await app.tap("Undo");
  await m.stock.recordStockCount({ productId: bread.id, countedQuantityMilli: 9_000 });
  await nodes().find((node) => node.props["data-look"] === "leave" && node.type === "button").props.onClick();
  await app.settle();
  assert.ok(app.text().includes(COUNTED));
  assert.equal(app.text().includes(FAILED), false);
  assert.equal((await reversals()).length, 0);
});

test("a sale undone on another phone: the open Details and the strip switch by themselves", async () => {
  await open();
  await sellEight();
  await app.tap("Details");
  assert.equal(has(app, /Send receipt/), true);
  await m.db.transactions.add(saleReversal(await theSale()));
  reloadQueries();
  await app.settle();
  assertUndoneScreen();
  assert.equal(lastSale(), null);

  await app.tap("Done");
  await sellEight();
  assert.ok(strip());
  await m.db.transactions.add(saleReversal(await theSale()));
  reloadQueries();
  await app.settle();
  assert.equal(strip(), null);
  assert.equal(lastSale(), null);
});

test("24: the undone sale is a muted row with the label and no plus, it opens the undone Details, and Money in leaves it out", async () => {
  await open();
  await m.sales.recordCashSale({ amountPesewas: 500 });
  const sale = await m.sales.recordCashSale({ amountPesewas: 800 });
  await m.sales.undoCashSale(sale.id, { from: "details" });
  await goTo(app, "TodaysTransactions");
  const rows = () => nodes().filter((node) => node.type === "button" && node.props["data-row-open"] !== undefined);
  const undone = rows().filter((node) => textOf(node).includes("Undone"));
  assert.deepEqual([rows().length, undone.length], [2, 1]);
  assert.match(textOf(undone[0]), /^Sale₵8\.00Undone/, "no plus, no Cash chip");
  assert.match(undone[0].props.className, /text-\[#475569\]/);
  assert.match(textOf(nodes().find((node) => node.props["data-summary"] === "money-in")), /₵5\.00/);
  await undone[0].props.onClick();
  await app.settle();
  assertUndoneScreen();
  assert.match(app.text(), /₵8\.00/);
});

test("wide: 24 shows dashes and the totals leave it out; Home does not list it", async () => {
  await open("owner", { width: 1280 });
  await m.sales.recordCashSale({ amountPesewas: 500 });
  const sale = await m.sales.recordCashSale({ amountPesewas: 800 });
  await m.sales.undoCashSale(sale.id, { from: "details" });
  await app.tab("Home");
  const listed = nodes().filter((node) => node.props["data-home-row"] === "").map((node) => node.props["data-row-id"]);
  assert.equal(listed.length, 1);
  assert.equal(listed.includes(sale.id), false);
  await goTo(app, "TodaysTransactions");
  const row = nodes().find((node) => node.type === "tr" && node.props["data-undone"] === "");
  assert.match(textOf(row), /Sale.*Undone.*₵8\.00.*———$/);
  assert.equal(textOf(nodes().find((node) => node.props["data-cell"] === "total-money-in")), "₵5.00");
});

test("wide: 30 straight after the sale has Undo with the countdown; after it, the undone state with New sale", async () => {
  await open("owner", { width: 1280 });
  await sellEight();
  assert.equal(app.route, "SaleRecorded");
  assert.match(textOf(undoButton()), /Undo · (10|9)s/);
  assert.equal(has(app, /Send receipt/), true, "Send receipt works at once");
  await app.tap("Undo");
  assert.doesNotMatch(app.text(), /Undo this sale\?/, "no question in the ten seconds");
  assert.equal((await reversals()).length, 1);
  assertUndoneScreen();
  assert.equal(has(app, /New sale/), true);
});

test("shared phone: no Undo for another seller; with nobody chosen 87 asks first, then the undo runs for the signed-in person and is refused for another", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [ESI, KOFI] });
  await open("sellerWithEveryRight");
  const first = await m.sales.recordCashSale({ amountPesewas: 800 });
  const second = await m.sales.recordCashSale({ amountPesewas: 900 });
  const confirm = async () => {
    await app.tap("Undo");
    await nodes().find((node) => node.props["data-look"] === "leave" && node.type === "button").props.onClick();
    await app.settle();
  };

  m.sellingAs.chooseSeller(KOFI, shopId);
  await view(first.id);
  assert.equal(undoButton(), null, "Kofi has no Undo");

  m.sellingAs.clearSeller();
  await app.settle();
  assert.ok(undoButton(), "nobody chosen: the button shows");
  await confirm();
  assert.match(app.text(), /Who is selling\?/);
  assert.equal((await reversals()).length, 0, "87 comes before the save");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.equal((await reversals()).length, 0);
  assert.ok(app.text().includes(FAILED));

  m.sellingAs.clearSeller();
  await app.phoneBack();
  await view(second.id);
  await confirm();
  m.sellingAs.chooseSeller(ESI, shopId);
  await app.settle();
  assert.deepEqual((await reversals()).map((record) => record.reversalOfTransactionId), [second.id]);
  assertUndoneScreen();
});

test("the owner's words: two reasons, one line for everything else and for a save that timed out", async () => {
  const { undoSaleMessage, undoSecondsLeft } = await loadJsx("src/pos/saleUndo.js", ENV);
  const { UNDO_SALE_ERROR } = m.sales;
  for (const code of Object.values(UNDO_SALE_ERROR)) {
    const expected = { otherDay: OTHER_DAY, countedSince: COUNTED }[code] ?? FAILED;
    assert.equal(undoSaleMessage(code), expected, code);
  }
  assert.equal(undoSaleMessage(undefined), FAILED, "a timeout has no code");
  assert.deepEqual([0, 1, 9_999, 10_000, 60_000, -1].map((ms) => undoSecondsLeft(1_000_000, 1_000_000 + ms)), [10, 10, 1, 0, 0, 0]);
});
