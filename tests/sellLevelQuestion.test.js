import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on Sell, part 2: the question of Who owes you? when the person picked sells at another level.
const BASE = "level-base";
const QUESTION = "Use Ama’s Wholesale prices?";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
});

const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const draft = () => globalThis.__posSaleDraft.get().saleCustomer ?? {};
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];
const buttons = (app) => nodes(app).filter((node) => node.type === "button").map((node) => textOf(node).trim());
const asking = (app) => app.text().includes(QUESTION);
const owed = (app) => textOf(marked(app, "data-owed-tile")[0]);

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function person(id, name, priceLevelId) {
  await m.db.customers.add({ id, name, nameLower: name.toLowerCase(), phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, ...(priceLevelId && { priceLevelId }) });
}
// Milo 12, at Wholesale 10; Ama buys at Wholesale, Kofi and Esi at Retail.
async function start({ levels = [level(BASE, null, 0, true), level("w", "Wholesale", 1)], width } = {}) {
  await m.db.priceLevels.bulkAdd(levels);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  await m.db.itemPrices.add({ id: "p-w", productId: milo.id, priceLevelId: "w", pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await person("c-ama", "Ama", "w");
  await person("c-kofi", "Kofi");
  await person("c-esi", "Esi");
  const app = await openAs(m, shopId, "owner", { width });
  app.restoreConsole();
  await settled(app);
  await settled(app);
  return app;
}
async function toOwe(app) {
  nodes(app).find((node) => node.props?.["data-item-tile"] === "Milo").props.onClick();
  await settled(app);
  if (app.button(/^Next · /)) await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
}
// A person who owes nothing is found by search.
async function pick(app, name) {
  nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel")).props.onChange({ target: { value: name } });
  // Settle only: reloading the queries here would mount an open sheet again and clear its search.
  await app.settle();
  const row = nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes(name));
  assert.ok(row, `${name} in the picker: ${app.text()}`);
  row.props.onClick();
  await settled(app);
}
const answer = async (app, words) => { await app.tap(words); return settled(app); };

test("another level: the question, and Use prices the sale again and 17 shows the new amount", async () => {
  const app = await start();
  await toOwe(app);
  assert.equal(owed(app), "Owed₵12.00");
  await pick(app, "Ama");
  assert.ok(asking(app), app.text());
  assert.deepEqual(buttons(app).slice(-2), ["Use Wholesale prices", "Keep Retail prices"]);
  assert.equal(buttons(app).filter((words) => words === "Cancel").length, 0);
  assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 1);
  assert.deepEqual(draft(), {}, "nothing changes before the answer");

  await answer(app, "Use Wholesale prices");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" });
  assert.equal(owed(app), "Owed₵10.00");
  assert.deepEqual(cart().map((line) => [line.unitPricePesewas, line.priceLevelId]), [[1000, "w"]]);

  await app.tap("Next");
  await app.tap(/^Save/);
  await settled(app);
  const [debt] = await m.db.debts.toArray();
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([debt.customerId, debt.amountPesewas, sale.priceLevelId], ["c-ama", 1000, "w"]);
});

test("Keep sets the customer and leaves the level and the prices", async () => {
  const app = await start();
  await toOwe(app);
  await pick(app, "Ama");
  await answer(app, "Keep Retail prices");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-ama" }, "the level stays: the base, stored as nothing");
  assert.equal(owed(app), "Owed₵12.00");
  assert.equal(cart()[0].unitPricePesewas, 1200);
  await pick(app, "Ama");
  assert.equal(asking(app), false, "already the sale's customer");
});

test("the phone's back answers Keep and stays on 17", async () => {
  const app = await start();
  await toOwe(app);
  await pick(app, "Ama");
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-ama" });
  assert.equal(owed(app), "Owed₵12.00");
});

test("the same level asks nothing: with no customer the pick stays off the draft, with one it becomes the customer", async () => {
  const app = await start();
  await toOwe(app);
  await pick(app, "Kofi");
  assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 0);
  assert.deepEqual(draft(), {});
});

test("a customer on the draft: a person at its level is taken without a question; one at another is asked about", async () => {
  const app = await start();
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  await pick(app, "Ama");
  await toOwe(app);
  assert.equal(asking(app), false, "the draft's own customer");
  await pick(app, "Kofi");
  assert.match(app.text(), /Use Kofi’s Retail prices\?/);
  await answer(app, "Use Retail prices");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: BASE });
  assert.equal(owed(app), "Owed₵12.00");
  await pick(app, "Esi");
  assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 0);
  assert.deepEqual(draft(), { customerId: "c-esi", priceLevelId: BASE });
});

test("a shop with one level asks nothing", async () => {
  const app = await start({ levels: [level(BASE, null, 0, true)] });
  await toOwe(app);
  await pick(app, "Ama");
  assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 0);
  assert.deepEqual(draft(), {});
});

test("wide: the question is the wide dialog, and Use prices the sale again", async () => {
  const app = await start({ width: 1024 });
  nodes(app).find((node) => node.props?.["data-item-tile"] === "Milo").props.onClick();
  await settled(app);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await pick(app, "Ama");
  assert.equal(marked(app, "data-wide-dialog").length, 1);
  await answer(app, "Use Wholesale prices");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  assert.equal(owed(app), "Owed₵10.00");
});
