import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { loadStockNow } from "../src/db/stockBatches.js";
import { countStockLevels } from "../src/lib/stockLevel.js";
import { NOT_IN_TOTAL } from "../src/pos/combinedMoney.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { decideKinds, readStockValues, readViewerShops, stockOf, viewerHomeFigures } from "../src/pos/viewerHomeFigures.js";
import { shelfValue } from "../src/utils/shelfValue.js";
import { product, sale, saleLine, stockEvent } from "./helpers/builders.js";

// rules_global.view_only_owner point 6: what Home of the owner who may only look shows. Its figures are those of My
// money, Items and Money on your shelf for the same shop and period.

const NOW = new Date("2026-11-18T15:00:00");
const PERIOD = buildMyMoneyPeriod("month", NOW);
const at = (text) => new Date(text).getTime();

beforeEach(async () => {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
});

// --- What the cards say (pure) ---

const shop = ({ sales = 1000, method = "blended", items = 10, withCost = 10 } = {}) => ({
  figures: { summary: { sales }, estimated: { method } }, stock: { items, withCost }
});

test("Profit or Estimated profit, amount or number: one kind for the whole screen, decided by the weakest shop", () => {
  const kinds = (rows) => Object.values(decideKinds(rows, true));
  assert.deepEqual(kinds([shop(), shop()]), ["counted", "amount"], "all shops good");
  assert.deepEqual(kinds([shop(), shop({ method: "cash", withCost: 4 })]), ["estimated", "number"], "one shop below half");
  assert.deepEqual(kinds([shop({ withCost: 5 })]), ["counted", "amount"], "exactly half is enough");
  assert.deepEqual(kinds([shop({ method: "cash", withCost: 0 })]), ["estimated", "number"], "none counted");
  assert.deepEqual(kinds([shop({ sales: 0, method: "cash" })]), ["estimated", "amount"], "no sales");
  assert.deepEqual(kinds([shop(), shop({ sales: 0, method: "cash", items: 0, withCost: 0 })]), ["counted", "amount"], "a shop with nothing in it does not decide");
  assert.deepEqual(kinds([]), ["estimated", "number"], "no shop is here yet");
  assert.deepEqual(decideKinds([shop()], false), { profit: null, stock: "number" }, "without the switch: never a profit, never an amount");
});

test("the number of items, low and none left are the counts of the tiles on Items; a removed item is in none", () => {
  const items = [
    product({ name: "Rice", trackStock: true, onHandMilli: 1000, lowStockAtMilli: 5000, cost_price_pesewas: 400 }),
    product({ name: "Milk", trackStock: true, onHandMilli: 0 }),
    product({ name: "Airtime" }),
    product({ name: "Gone", trackStock: true, onHandMilli: 0, deletedAt: 5 })
  ];
  const { low, none } = countStockLevels(items.slice(0, 3));
  assert.deepEqual(stockOf(items), { items: 3, low, none, withCost: 1 });
  assert.deepEqual([low, none], [1, 1]);
});

// --- Against My money, on records ---

const line = (item, fields) => saleLine({ productId: item.id, name: item.name, ...fields }, { saved: true });
const sold = (id, item, quantity, { price = 1000, cost, day = "17" } = {}) => sale({
  id, createdAt: at(`2026-11-${day}T09:00:00`), amountPesewas: price * quantity,
  items_json: JSON.stringify([line(item, { unitPricePesewas: price, quantity, ...(cost !== undefined && { cost }) })])
});

async function fill(shopId, tables) {
  const database = createShopDatabase(shopId);
  await database.open();
  for (const [table, rows] of Object.entries(tables)) await database.table(table).bulkPut(rows);
  database.close();
}

async function ownMoney(shopId) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    return await loadMyMoneyReport({ period: PERIOD, now: NOW, database });
  } finally {
    database.close();
  }
}

// Two shops with costs. Madina: three sales, one of them undone; Osu: one sale and a transport cost.
async function twoShops({ osuCost = 300 } = {}) {
  const [madina, osu] = [await createShop("Madina"), await createShop("Osu")];
  const rice = product({ name: "Rice", cost_price_pesewas: 400, trackStock: true, onHandMilli: 5000 });
  const soap = product({ name: "Soap", ...(osuCost !== null && { cost_price_pesewas: osuCost }), trackStock: true, onHandMilli: 0 });
  await fill(madina.id, {
    products: [rice],
    stockEvents: [stockEvent({ id: "in-1", productId: rice.id, quantity: 8, unitCostPesewas: 400, createdAt: at("2026-11-01T08:00:00") })],
    transactions: [
      sold("m1", rice, 2, { cost: 400 }), sold("m2", rice, 1, { cost: 400, day: "02" }), sold("m3", rice, 7, { cost: 400 }),
      { id: "m4", type: "income_reversal", reversalOfTransactionId: "m3", amountPesewas: 7000, createdAt: at("2026-11-18T10:00:00") }
    ]
  });
  await fill(osu.id, {
    products: [soap],
    transactions: [
      sold("o1", soap, 4, { cost: osuCost }),
      { id: "o2", type: "expense", category: "transport", amountPesewas: 250, paidAmountPesewas: 250, payment_method: "cash", createdAt: at("2026-11-18T11:00:00") }
    ]
  });
  await openShop(madina.id);
  return [madina, osu].map(({ id, name }) => ({ id, name, whole: true }));
}

async function home(shops, { seesProfit = true, only = null } = {}) {
  const shown = only ? shops.filter(({ id }) => id === only) : shops;
  const openId = shops[0].id;
  const read = await readViewerShops({ period: PERIOD, shops: shown, openId });
  return viewerHomeFigures({ ...read, seesProfit, values: seesProfit ? await readStockValues({ shops: shown, openId }) : null });
}

test("each shop on Home has the sales and the profit of its own My money, and the cards are their sum", async () => {
  const shops = await twoShops();
  const figures = await home(shops);
  const own = [await ownMoney(shops[0].id), await ownMoney(shops[1].id)];
  assert.deepEqual(figures.kinds, { profit: "counted", stock: "amount" });
  figures.rows.forEach((row, index) => {
    assert.equal(row.sales, own[index].summary.sales, "sales");
    assert.equal(row.profit, own[index].itemProfit.profitPesewas, "profit");
  });
  assert.equal(figures.sales, own[0].summary.sales + own[1].summary.sales);
  assert.equal(figures.profit, own[0].itemProfit.profitPesewas + own[1].itemProfit.profitPesewas);
  assert.deepEqual(figures.rows.map(({ salesCount }) => salesCount), [2, 1], "the undone sale is out");
  assert.equal(figures.salesCount, 3);
  assert.deepEqual([figures.lines.countedLines, figures.lines.totalLines], [3, 3]);
  for (const { id } of shops) {
    const one = await home(shops, { only: id });
    const [report] = own.filter((_, index) => shops[index].id === id);
    assert.deepEqual([one.sales, one.profit], [report.summary.sales, report.itemProfit.profitPesewas], "one shop chosen");
  }
});

test("one shop without costs: every shop shows the estimate of its My money, and the stock is a number of items", async () => {
  const shops = await twoShops({ osuCost: null });
  const figures = await home(shops);
  const own = [await ownMoney(shops[0].id), await ownMoney(shops[1].id)];
  assert.deepEqual(figures.kinds, { profit: "estimated", stock: "number" });
  // Osu has no cost and bought no stock: No profit yet, an empty place (noProfitYet.test.js).
  assert.deepEqual(figures.rows.map(({ profit }) => profit), [own[0].estimatedProfit.amount, null]);
  // The total leaves Osu out: its estimate would be its sales less the transport. Madina's is the same kind, an estimate.
  assert.ok(own[1].estimatedProfit.amount > 0, "control: Osu's old estimate is an amount");
  assert.equal(figures.profit, own[0].estimatedProfit.amount);
  assert.equal(figures.profit, figures.rows.reduce((total, { profit }) => total + (profit ?? 0), 0), "the total is the sum of the rows");
  assert.equal(figures.noProfitYet, false);
  assert.equal(figures.estimatedMethod, "blended");
  assert.equal(figures.sales, own[0].summary.sales + own[1].summary.sales, "the sales keep every shop");
  assert.equal(figures.stock.value, undefined);
  assert.equal(figures.stock.items, 2);
  assert.deepEqual((await home(shops, { only: shops[0].id })).kinds, { profit: "counted", stock: "amount" }, "the good shop alone");
});

test("a shop that bought stock, one without costs, and only the second alone: the sum under the profit is of the shops in it", async () => {
  const [, osu] = await twoShops({ osuCost: null });
  const accra = await createShop("Accra");
  const milk = product({ name: "Milk" });
  await fill(accra.id, {
    products: [milk],
    transactions: [
      sold("a1", milk, 9),
      { id: "a2", type: "expense", category: "stock", amountPesewas: 6000, paidAmountPesewas: 6000, payment_method: "cash", createdAt: at("2026-11-16T08:00:00") }
    ]
  });
  await openShop(accra.id);
  const shops = [{ id: accra.id, name: "Accra", whole: true }, osu];
  const figures = await home(shops);
  assert.deepEqual(figures.rows.map(({ profit }) => profit), [3000, null]);
  assert.deepEqual([figures.profit, figures.estimatedMethod], [3000, "cash"]);
  const { sales, stockBought, otherCosts, returned, corrected } = figures.profitSummary;
  assert.deepEqual([sales, stockBought, otherCosts], [9000, 6000, 0], "Osu's sales and transport are not in it");
  assert.equal(sales - returned - stockBought - otherCosts - corrected, figures.profit);
  assert.equal(figures.sales, 13000);
  assert.equal((await home(shops, { only: osu.id })).noProfitYet, true, "alone it has the words and no amount");
});

test("the amount of the stock is Money on your shelf; with nothing that has a value it is the number of items", async () => {
  const shops = await twoShops();
  const figures = await home(shops);
  const database = createShopDatabase(shops[0].id);
  await database.open();
  const { items, products } = await loadStockNow({ withCost: true }, database);
  database.close();
  const shelf = shelfValue(items, new Map(products.map(({ id, name }) => [id, name])));
  assert.equal(figures.rows[0].stock.value, Number(shelf.totalPesewas));
  assert.equal(figures.stock.value, 5 * 400, "8 came in, 3 are sold (the undone sale gave its 7 back)");
  const read = await readViewerShops({ period: PERIOD, shops, openId: shops[0].id });
  const unread = viewerHomeFigures({ ...read, seesProfit: true, values: new Map([[shops[0].id, 2000]]) });
  assert.deepEqual([unread.kinds.stock, unread.stock.value], ["number", undefined], "a shop whose stock could not be read: no amount that is too low");
  const waiting = viewerHomeFigures({ ...read, seesProfit: true, values: null });
  assert.deepEqual([waiting.kinds.stock, waiting.stock.value], ["amount", undefined], "still being read");
  assert.equal(figures.stock.value, figures.rows.reduce((total, { stock }) => total + stock.value, 0));
  const osu = await home(shops, { only: shops[1].id });
  assert.deepEqual([osu.kinds.stock, osu.stock.value, osu.stock.items, osu.stock.none], ["number", undefined, 1, 1]);
});

test("without the switch no profit and no value is in the figures at all", async () => {
  const figures = await home(await twoShops(), { seesProfit: false });
  assert.deepEqual(figures.kinds, { profit: null, stock: "number" });
  assert.deepEqual([figures.profit, figures.stock.value], [null, undefined]);
  for (const row of figures.rows) assert.deepEqual([row.profit, row.stock.value], [null, undefined]);
});

test("a shop that is not whole is not read; one in another currency is a row with its reason, not in the sum", async () => {
  const [madina, osu] = await twoShops();
  const half = await home([madina, { ...osu, whole: false }]);
  assert.deepEqual(half.rows.map(({ id }) => id), [madina.id]);
  assert.equal(half.sales, (await ownMoney(madina.id)).summary.sales, "the cards add the shops that are there");

  const lagos = await createShop("Lagos", { country: "NG" });
  await fill(lagos.id, { transactions: [sale({ id: "l1", createdAt: at("2026-11-17T09:00:00"), amountPesewas: 5000 })] });
  await openShop(madina.id);
  const three = await home([madina, osu, { id: lagos.id, name: "Lagos", whole: true }]);
  assert.equal(three.rows[2].reason, NOT_IN_TOTAL.currency);
  assert.equal(three.sales, (await home([madina, osu])).sales);

  const reloading = await home([{ ...madina, whole: false }, osu]);
  assert.equal(reloading.rows[0].reason, null, "the open shop is loading: the others keep their figures");
  assert.equal(reloading.sales, (await ownMoney(osu.id)).summary.sales);
});
