import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { setPreference } from "../src/db/preferences.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, sale, saleLine } from "./helpers/builders.js";

// Wiring 33 PROFIT COST BUTTON (owner, 13 Dec 2026, ITEM 16): “Add costs to the rest” shows ONLY when a
// sales line of the period belongs to a CURRENT item that has no cost price. A typed amount, an item
// deleted after the sale and a line that cannot be read while its item has a cost can never be fixed by
// adding a cost: no button. “Profit counts N of M sales lines” and the helper keep showing while N < M.

globalThis.HTMLElement ??= class {};
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
let liveResults = new Map();

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  liveResults = new Map();
  setLiveQuery((deps, query) => {
    const key = `${String(query)}|${JSON.stringify(deps.map((dep) => (typeof dep === "number" && dep > 1e12 ? "now" : dep)))}`;
    if (!liveResults.has(key)) {
      liveResults.set(key, undefined);
      Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
    }
    return liveResults.get(key);
  });
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments", "syncState", "products"].map((name) => db.table(name).clear()));
  await appDb.settings.clear();
  await setPreference("posSetupCompleted", true);
});

const rice = product({ name: "Rice", cost_price_pesewas: 400 });
const others = [2, 3, 4, 5].map((n) => product({ name: `Item ${n}`, cost_price_pesewas: 100 }));
const line = (item, fields) => saleLine({ productId: item.id, name: item.name, unit: item.unit, ...fields }, { saved: true });
const riceLine = () => line(rice, { unitPricePesewas: 500, cost: 400 });
const typedLine = () => saleLine({ productId: null, name: "Other amount", unitPricePesewas: 200 }, { saved: true });
const today = (fields) => sale({ createdAt: Date.now(), ...fields });

// The owner's shop: 5 items, all with a cost; Rice sold twice, one sale also has a typed ₵2.00 line.
async function ownersShop(extra = { products: [], sales: [] }) {
  await db.products.bulkPut([rice, ...others, ...extra.products]);
  await db.transactions.bulkPut([
    today({ amountPesewas: 500, items: [riceLine()] }),
    today({ amountPesewas: 700, items: [riceLine(), typedLine()] }),
    ...extra.sales
  ]);
}

const day = () => loadMyMoneyReport({ period: "day", now: new Date() });
const counts = (report) => [report.itemProfit.countedLines, report.itemProfit.totalLines];

async function openMyMoney() {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const view = render({ type: MyMoney, props: { onNavigate() {} } });
  for (let index = 0; index < 200 && !profitCard(view.tree); index += 1) {
    await tick();
    view.rerender();
  }
  assert.ok(profitCard(view.tree), "the item-level profit card is shown");
  return view;
}
const profitCard = (tree) => [...walk(tree)].find((node) => node.props?.["data-card"] === "profit" && node.props?.["data-profit-view"] === "items");
const costsButton = (tree) => [...walk(tree)].find((node) => node.type === "button" && node.props?.["data-add-costs"] !== undefined);

test("owner's case: every item has a cost and the only uncounted line is typed: no button, 2 of 3 still shows", async () => {
  await ownersShop();
  const report = await day();
  assert.deepEqual(counts(report), [2, 3]);
  assert.equal(report.profitDetails.canAddCosts, false);
  assert.deepEqual(report.profitDetails.typed, { lines: 1, pesewas: 200 });

  const view = await openMyMoney();
  const text = textOf(profitCard(view.tree));
  assert.match(text, /Profit counts 2 of 3 sales lines/);
  assert.match(text, /A good guess, not exact/);
  assert.doesNotMatch(text, /Add costs to the rest/);
  assert.equal(costsButton(view.tree), undefined, "no Add costs to the rest");
});

test("a current item without a cost sold in the period: the button shows and opens My items", async () => {
  const soap = product({ name: "Soap" });
  await ownersShop({ products: [soap], sales: [today({ amountPesewas: 300, items: [line(soap, { unitPricePesewas: 300 })] })] });
  const report = await day();
  assert.deepEqual(counts(report), [2, 4]);
  assert.equal(report.profitDetails.canAddCosts, true);

  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const visits = [];
  const view = render({ type: MyMoney, props: { onNavigate: (to) => visits.push(to) } });
  for (let index = 0; index < 200 && !costsButton(view.tree); index += 1) {
    await tick();
    view.rerender();
  }
  assert.match(textOf(profitCard(view.tree)), /Profit counts 2 of 4 sales lines/);
  assert.ok(costsButton(view.tree), "Add costs to the rest shows");
  costsButton(view.tree).props.onClick();
  assert.deepEqual(visits, ["MyItems"], "its target is unchanged");
});

test("an item deleted after the sale with no cost: no button", async () => {
  const gone = product({ name: "Old soap", deletedAt: Date.now() - 1000 });
  await ownersShop({ products: [gone], sales: [today({ amountPesewas: 300, items: [line(gone, { unitPricePesewas: 300 })] })] });
  const report = await day();
  assert.deepEqual(counts(report), [2, 4]);
  assert.equal(report.profitDetails.canAddCosts, false);
  assert.equal(report.profitDetails.notCounted.length, 1, "the sheet still lists it under Not counted");

  const view = await openMyMoney();
  assert.match(textOf(profitCard(view.tree)), /Profit counts 2 of 4 sales lines/);
  assert.equal(costsButton(view.tree), undefined);
});

test("an item that was never in the list (record gone): no button", async () => {
  const unknown = product({ name: "Mystery" });
  await ownersShop({ products: [], sales: [today({ amountPesewas: 300, items: [line(unknown, { unitPricePesewas: 300 })] })] });
  const report = await day();
  assert.equal(report.profitDetails.canAddCosts, false);
});

test("a damaged line (its item has a cost, the line cannot be read): no button", async () => {
  const broken = { ...riceLine(), quantityMilli: "x" };
  await ownersShop({ products: [], sales: [{ ...today({ amountPesewas: 500, items: [riceLine()] }), items_json: JSON.stringify([broken]) }] });
  const report = await day();
  assert.ok(report.itemProfit.countedLines < report.itemProfit.totalLines, "the damaged line is not counted");
  assert.equal(report.profitDetails.notCounted.length, 1);
  assert.equal(report.profitDetails.canAddCosts, false);
});

test("the cost entered on the last missing item: the button goes at once, on the next read", async () => {
  const soap = product({ name: "Soap" });
  await ownersShop({ products: [soap], sales: [today({ amountPesewas: 300, items: [line(soap, { unitPricePesewas: 300 })] })] });
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const view = render({ type: MyMoney, props: { onNavigate() {} } });
  for (let index = 0; index < 200 && !costsButton(view.tree); index += 1) {
    await tick();
    view.rerender();
  }
  assert.ok(costsButton(view.tree), "shown while Soap has no cost");

  await db.products.update(soap.id, { cost_price_pesewas: 200 });
  liveResults = new Map(); // the live query re-reads after a products change
  for (let index = 0; index < 200 && (costsButton(view.tree) || !profitCard(view.tree)); index += 1) {
    await tick();
    view.rerender();
  }
  assert.equal(costsButton(view.tree), undefined, "gone without leaving the screen");
  assert.match(textOf(profitCard(view.tree)), /Profit counts 3 of 4 sales lines/, "only the typed line is left");
});

test("every line counted, and a period with no sales: as before", async () => {
  await db.products.bulkPut([rice]);
  await db.transactions.bulkPut([today({ amountPesewas: 500, items: [riceLine()] })]);
  const report = await day();
  assert.deepEqual(counts(report), [1, 1]);
  assert.equal(report.profitDetails.canAddCosts, false);
  const view = await openMyMoney();
  assert.match(textOf(profitCard(view.tree)), /Profit counts the 1 sales line\. A good guess, not exact\./);
  assert.equal(costsButton(view.tree), undefined);

  await db.transactions.clear();
  const empty = await day();
  assert.deepEqual(counts(empty), [0, 0]);
  assert.equal(empty.profitDetails.canAddCosts, false);
});
