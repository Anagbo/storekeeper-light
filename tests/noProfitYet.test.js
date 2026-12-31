import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { noProfitYet } from "../src/lib/blendedProfit.js";
import { loadCombinedMoney } from "../src/pos/combinedMoney.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { readViewerShops, viewerHomeFigures } from "../src/pos/viewerHomeFigures.js";
import { product, sale, saleLine } from "./helpers/builders.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// No profit yet: a shop with sales, no counted cost and no stock bought in the period nor in the four weeks before it
// shows no Estimated profit. Every other shop shows exactly what it showed before.

const NOW = new Date("2026-11-18T15:00:00"); // a Wednesday; the week starts on Mon 16 Nov, the four weeks before it on 19 Oct.
const WEEK = buildMyMoneyPeriod("week", NOW);
const at = (text) => new Date(text).getTime();
const WORDS = "No profit yet. Add what you paid for your stock to see it.";

beforeEach(async () => {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
});
afterEach(() => setLiveQuery(null));

const rice = product({ name: "Rice" });
const sold = (id, quantity, { cost = null, day = "2026-11-17", item = rice } = {}) => sale({
  id, createdAt: at(`${day}T09:00:00`), amountPesewas: 1000 * quantity,
  items_json: JSON.stringify([saleLine({ productId: item.id, name: item.name, unitPricePesewas: 1000, quantity, cost }, { saved: true })])
});
const spent = (id, category, amountPesewas, time) => ({ id, type: "expense", category, amountPesewas, paidAmountPesewas: amountPesewas, payment_method: "cash", createdAt: at(time) });
const undone = (id, of, amountPesewas, time) => ({ id, type: "income_reversal", reversalOfTransactionId: of, amountPesewas, createdAt: at(time) });
const TRANSPORT = spent("t", "transport", 250, "2026-11-17T10:00:00");
const OLD = sold("old", 1, { day: "2026-08-03" });

// What a shop has, whether it is No profit yet in this week, and the Estimated profit it showed before this rule.
const CASES = {
  "nothing bought": [{ transactions: [sold("a", 3), TRANSPORT, OLD] }, true],
  "bought a minute before the four weeks": [{ transactions: [sold("a", 3), spent("s", "stock", 900, "2026-10-18T23:59:00")] }, true],
  "bought in the four weeks, but undone": [{ transactions: [sold("a", 3), spent("s", "stock", 900, "2026-11-02T10:00:00"), undone("r", "s", 900, "2026-11-02T10:05:00")] }, true],
  "bought in the first minute of the four weeks": [{ transactions: [sold("a", 3), TRANSPORT, OLD, spent("s", "stock", 900, "2026-10-19T00:00:00")] }, false, 2750],
  "bought just before the week": [{ transactions: [sold("a", 3), TRANSPORT, spent("s", "stock", 900, "2026-11-15T23:59:00")] }, false, 2750],
  "bought in the week": [{ transactions: [sold("a", 3), TRANSPORT, spent("s", "stock", 900, "2026-11-16T10:00:00")] }, false, 1850],
  "a cost on one small line": [{ transactions: [sold("a", 9), sold("b", 1, { cost: 400 }), TRANSPORT] }, false, 9750],
  "a cost on every line": [{ transactions: [sold("a", 3, { cost: 400 }), TRANSPORT] }, false, 1550],
  "the item has a cost now": [{ products: [{ ...rice, cost_price_pesewas: 400 }], transactions: [sold("a", 3), TRANSPORT] }, false, 1550],
  "no sales": [{ transactions: [TRANSPORT, OLD] }, false, -250],
  "nothing at all": [{ transactions: [] }, false, 0]
};

async function shopWith(name, { products = [rice], transactions }) {
  const { id } = await createShop(name);
  const database = createShopDatabase(id);
  await database.open();
  await database.products.bulkPut(products);
  await database.transactions.bulkPut(transactions);
  const report = await loadMyMoneyReport({ period: WEEK, now: NOW, database });
  database.close();
  return { id, name, whole: true, report };
}

const shopInfo = (shops) => ({ period: WEEK, shops: shops.map(({ id, name }) => ({ id, name, parked: false })), openId: shops[0].id });
async function drawn(props, report) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => report);
  const view = render({ type: MyMoney, props: { onNavigate() {}, loadStaffNames: async () => new Map(), params: { moneyChoice: { kind: "week" } }, ...props } });
  const card = [...walk(view.tree)].find((node) => node.props?.["data-profit-view"] === "estimated");
  return card && textOf(card);
}

test("the rule: sales, no counted cost, no stock bought in the period nor in the four weeks before", () => {
  const yes = { sales: 1000, countedLines: 0, stockBought: 0, stockBefore: 0 };
  assert.equal(noProfitYet(yes), true);
  for (const change of [{ sales: 0 }, { countedLines: 1 }, { stockBought: 1 }, { stockBefore: 1 }, { stockBefore: undefined }]) {
    assert.equal(noProfitYet({ ...yes, ...change }), false, JSON.stringify(change));
  }
});

test("one shop: only the words when nothing was bought and no cost is known; else the amount and the lines of before", async () => {
  for (const [name, [records, expected, amount]] of Object.entries(CASES)) {
    const { report } = await shopWith(name, records);
    assert.equal(report.noProfitYet, expected, name);
    const text = await drawn({}, report);
    if (expected) {
      assert.equal(text, `Estimated profit${WORDS}`, name);
    } else {
      assert.equal(report.estimatedProfit.amount, amount, name);
      const { noProfitYet: _flag, ...before } = report;
      assert.equal(text, await drawn({}, before), `${name}: the card of before`);
      assert.doesNotMatch(text, /No profit yet/, name);
    }
  }
});

test("the average of four weeks stands under an amount, not under the words", async () => {
  const [bare] = CASES["nothing bought"];
  const [bought] = CASES["bought in the first minute of the four weeks"];
  const { report } = await shopWith("Bare", bare);
  assert.notEqual(report.averageProfitPesewas, null);
  assert.doesNotMatch(await drawn({}, report), /Average/);
  assert.match(await drawn({}, (await shopWith("Bought", bought)).report), /Average of last 4 weeks/);
});

test("without the right to see profit, or with the switch off, there is no card and nothing about profit", async () => {
  const [bare] = CASES["nothing bought"];
  const { report } = await shopWith("Bare", bare);
  assert.equal(await drawn({}, { ...report, showProfit: false, noProfitYet: true }), undefined);
});

test("All shops: the words only when it is so for every shop in the sum; the sum is of the shops that have a profit", async () => {
  const bare = await shopWith("Bare", CASES["nothing bought"][0]);
  const bare2 = await shopWith("Bare 2", CASES["bought a minute before the four weeks"][0]);
  const bought = await shopWith("Bought", CASES["bought just before the week"][0]);
  const quiet = await shopWith("Quiet", CASES["no sales"][0]);
  await openShop(bare.id);
  const sum = (shops) => loadCombinedMoney(shopInfo(shops));
  assert.equal((await sum([bare, bare2])).noProfitYet, true);
  for (const others of [[bought], [quiet], [bare2, bought]]) {
    const combined = await sum([bare, ...others]);
    assert.equal(combined.noProfitYet, false, others.map(({ name }) => name).join());
    assert.equal(combined.estimated.amount, others.filter(({ report }) => !report.noProfitYet).reduce((total, { report }) => total + report.estimatedProfit.amount, 0));
  }
});

test("All shops, one shop with costs and one without: the profit is the first one’s alone, of its kind; the money and the rows have both", async () => {
  const bare = await shopWith("Bare", CASES["nothing bought"][0]); // its old estimate would be 27.50
  const costed = await shopWith("Costed", CASES["a cost on every line"][0]);
  const bought = await shopWith("Bought", CASES["bought in the week"][0]);
  await openShop(bare.id);
  const combined = await loadCombinedMoney(shopInfo([bare, costed]));
  assert.deepEqual([combined.estimated, combined.estimatedProfit], [{ amount: 1550, method: "blended" }, 1550]);
  assert.deepEqual(combined.itemProfit, { profitPesewas: 1800, countedLines: 1, totalLines: 2 }, "counted lines of both, the profit of one");
  assert.deepEqual([combined.summary.sales, combined.summary.moneyLeft], [6000, 5500], "the money figures have every shop");
  assert.deepEqual(combined.rows.map(({ name, moneyLeft }) => [name, moneyLeft]), [["Bare", 2750], ["Costed", 2750]]);
  // Cash-based: the sum under the figure is made of the same shops, so it adds up to it.
  const cash = await loadCombinedMoney(shopInfo([bare, bought]));
  assert.deepEqual(cash.estimated, { amount: 1850, method: "cash" });
  assert.deepEqual(cash.profitSummary, { sales: 3000, returned: 0, stockBought: 900, otherCosts: 250, corrected: 0 });
  const home = viewerHomeFigures({ ...(await readViewerShops({ ...shopInfo([bare, costed]), shops: [bare, costed] })), seesProfit: true });
  assert.deepEqual([home.kinds.profit, home.profit, home.rows.map(({ profit }) => profit)], ["estimated", combined.estimated.amount, [null, 1550]], "Home of the view-only owner says the same");
});

test("the viewer’s Home: no amount in the card and an empty place in the row of such a shop; every other row as before", async () => {
  const bare = await shopWith("Bare", CASES["nothing bought"][0]);
  const bought = await shopWith("Bought", CASES["bought in the week"][0]);
  await openShop(bare.id);
  const home = async (shops, seesProfit = true) => viewerHomeFigures({ ...(await readViewerShops({ ...shopInfo(shops), shops })), seesProfit });
  const one = await home([bare]);
  assert.deepEqual([one.kinds.profit, one.noProfitYet, one.rows[0].profit], ["estimated", true, null]);
  const two = await home([bare, bought]);
  assert.equal(two.noProfitYet, false);
  assert.deepEqual(two.rows.map(({ profit }) => profit), [null, 1850]);
  assert.equal(two.profit, 1850, "the total leaves out the shop that has no profit yet (31 Dec 2026)");
  assert.equal((await home([bare], false)).kinds.profit, null, "without the switch: no profit card at all");
});
