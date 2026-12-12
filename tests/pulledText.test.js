import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { posText } from "../src/pos/i18n.js";
import { getLayout } from "../src/pos/layout.js";
import { applyPullPage } from "../src/sync/pull.js";
import customerFixture from "./fixtures/contract/things/customer.json" with { type: "json" };
import saleFixture from "./fixtures/contract/events/transaction.json" with { type: "json" };
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

beforeEach(async () => {
  for (const table of [db.customers, db.transactions, db.syncRejected, db.syncState]) await table.clear();
});

after(async () => {
  db.close();
  await db.delete();
});

async function renderLoaded(path, props) {
  const { default: Screen } = await loadJsx(path);
  const node = { type: Screen, props: { onBack() {}, ...props } };
  let query;
  setLiveQuery((_deps, run) => { query ??= run; return undefined; });
  try {
    render(node);
    const data = await query();
    setLiveQuery(() => data);
    return { data, tree: render(node).tree };
  } finally {
    setLiveQuery(null);
  }
}

function todaySale(id, payload = {}) {
  return { ...saleFixture, id, createdAt: Date.now(), payload: { ...saleFixture.payload, ...payload } };
}

test("pull: non-text customer fields become empty strings and the customer record screen renders", async () => {
  const { id, shopId, kind, at, changes } = customerFixture;
  const page = {
    cursor: 1,
    events: [],
    things: [{ id, shopId, kind, updatedAt: at, data: { ...changes, name: {}, phone: 241234567 } }]
  };
  assert.equal(await applyPullPage(currentShopDatabase(), page), 1);
  const customer = await db.customers.get(id);
  assert.equal(customer.name, "");
  assert.equal(customer.phone, "");
  assert.equal(customer.nameLower, "");

  const { tree } = await renderLoaded("src/pos/CustomerRecordView.jsx", { params: { customerId: id } });
  assert.match(textOf(tree), /This record could not be found\./);
});

test("pull: a sale with malformed text renders in Today’s transactions and replays without a conflict", async () => {
  const lines = JSON.parse(saleFixture.payload.items_json);
  lines[0].name = {};
  const sale = todaySale("sale-text", { customer_name: {}, note: [], items_json: JSON.stringify(lines) });
  const page = { cursor: 1, events: [sale], things: [] };
  assert.equal(await applyPullPage(currentShopDatabase(), page), 1);
  const stored = await db.transactions.get(sale.id);
  assert.equal(stored.customer_name, "");
  assert.equal(stored.note, "");
  assert.deepEqual(JSON.parse(stored.items_json), [{ ...lines[0], name: "" }, lines[1]]);
  assert.equal(await applyPullPage(currentShopDatabase(), page), 0);
  assert.equal(await db.syncRejected.count(), 0);

  const { data, tree } = await renderLoaded("src/pos/TodaysTransactions.jsx");
  assert.equal(data.status, "ready");
  assert.deepEqual(data.transactions.map(({ id }) => id), [sale.id]);
  assert.equal(data.totals.totalSales, 3300);
  assert.ok([...walk(tree)].some((node) => node.props?.["data-row-title"] !== undefined));
  assert.doesNotMatch(textOf(tree), /\[object Object\]/);
});

test("pull: string and object sale amounts remain stored and are left out of Today’s rows and totals", async (t) => {
  const sales = [
    todaySale("sale-good"),
    todaySale("sale-string-amount", { amountPesewas: "3300" }),
    todaySale("sale-object-amount", { amountPesewas: {} })
  ];
  assert.equal(await applyPullPage(currentShopDatabase(), { cursor: 3, events: sales, things: [] }), 3);
  assert.equal((await db.transactions.get(sales[1].id)).amountPesewas, "3300");
  assert.deepEqual((await db.transactions.get(sales[2].id)).amountPesewas, {});

  const warn = t.mock.method(console, "warn", () => {});
  const { data, tree } = await renderLoaded("src/pos/TodaysTransactions.jsx");
  assert.equal(data.status, "ready");
  assert.deepEqual(data.transactions.map(({ id }) => id), [sales[0].id]);
  assert.equal(data.totals.totalSales, 3300);
  assert.equal(data.totals.cashInflow, 3300);
  assert.ok(textOf(tree).includes(posText("money.uncountedSales", { n: 2 })));
  for (const sale of sales.slice(1)) {
    assert.ok(warn.mock.calls.some(({ arguments: [message] }) => message.includes(sale.id)));
  }

  const home = await renderLoaded("src/pos/Home.jsx", { layout: getLayout(1280), onNavigate() {} });
  assert.deepEqual(home.data.table.map(({ id }) => id), [sales[0].id]);
  assert.equal(home.data.totals.sales, 3300);
  assert.equal(home.data.uncounted.sales, 2);
});
