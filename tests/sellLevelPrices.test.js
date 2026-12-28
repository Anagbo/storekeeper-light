import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on Sell, part 2: the tiles and the cart at the sale's level, through the app.
const BASE = "0193a8c0-0000-7000-8000-000000000c00";
const WHOLE = "0193a8c0-0000-7000-8000-000000000c01";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
});

async function seedShop() {
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await m.db.priceLevels.bulkAdd([level(BASE, null, 0, true), level(WHOLE, "Wholesale", 1)]);
}
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];
const told = (lines) => lines.map((line) => [line.name, line.unitPricePesewas, line.priceLevelId, line.priceSource]);
const tilePrices = (app) => marked(app, "data-tile-price").map(textOf).sort().join(" ");
const tileOf = (app, name) => marked(app, "data-item-tile").find((node) => node.props["data-item-tile"] === name);

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function start({ width } = {}) {
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  await m.products.createProduct({ name: "Sugar", price: "8", cost: "5" });
  await m.db.itemPrices.add({ id: "p-milo", productId: milo.id, priceLevelId: WHOLE, pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await m.db.outbox.clear();
  const app = await openAs(m, shopId, "owner", { width });
  app.restoreConsole();
  await settled(app);
  await settled(app);
  return app;
}
async function addItem(app, name) {
  tileOf(app, name).props.onClick();
  await settled(app);
}
// The level rows of the customer sheet: index 0 is Retail, 1 Wholesale.
async function chooseLevel(app, index) {
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  marked(app, "data-sale-level")[index].props.onClick();
  await settled(app);
}

test("the tiles show the level's price, the cart takes it, and a change of level prices the cart again", async () => {
  await seedShop();
  const app = await start();
  assert.equal(tilePrices(app), "₵12.00 ₵8.00");
  await addItem(app, "Milo");
  assert.deepEqual(told(cart()), [["Milo", 1200, BASE, "level"]]);

  await chooseLevel(app, 1);
  assert.equal(tilePrices(app), "₵10.00 ₵8.00", "Sugar has no price at Wholesale: its own, unmarked");
  assert.deepEqual(told(cart()), [["Milo", 1000, WHOLE, "level"]]);
  assert.match(app.text(), /Next · ₵10\.00/);
  await addItem(app, "Sugar");
  assert.deepEqual(told(cart()), [["Milo", 1000, WHOLE, "level"], ["Sugar", 800, WHOLE, "fallback"]]);

  await chooseLevel(app, 0);
  assert.equal(tilePrices(app), "₵12.00 ₵8.00");
  assert.deepEqual(told(cart()), [["Milo", 1200, BASE, "level"], ["Sugar", 800, BASE, "level"]]);
  assert.match(app.text(), /Next · ₵20\.00/);
});

test("a level archived while the cart holds it prices the cart at the base", async () => {
  await seedShop();
  await m.db.priceLevels.add({ id: "0193a8c0-0000-7000-8000-000000000c02", name: "Distributor", isBase: false, sort: 2, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  const app = await start();
  await chooseLevel(app, 1);
  await addItem(app, "Milo");
  assert.equal(cart()[0].unitPricePesewas, 1000);
  await m.db.priceLevels.update(WHOLE, { archivedAt: 9 });
  await settled(app);
  assert.deepEqual(told(cart()), [["Milo", 1200, BASE, "level"]]);
  assert.equal(tilePrices(app), "₵12.00 ₵8.00");
});

test("Review and pay open over Sell follows a level archived under it", async () => {
  await seedShop();
  const app = await start();
  await chooseLevel(app, 1);
  await addItem(app, "Milo");
  await app.tap(/^Next · /);
  await settled(app);
  assert.equal(app.route, "ReviewAndPay");
  assert.match(app.text(), /₵10\.00/);
  await m.db.priceLevels.update(WHOLE, { archivedAt: 9 });
  await settled(app);
  await app.tap(/^Done$/);
  await settled(app);
  const [sale] = await m.db.transactions.toArray();
  assert.equal(sale.amountPesewas, 1200);
});

test("wide: This sale is priced again with the level", async () => {
  await seedShop();
  const app = await start({ width: 1024 });
  await addItem(app, "Milo");
  await chooseLevel(app, 1);
  assert.deepEqual(told(cart()), [["Milo", 1000, WHOLE, "level"]]);
  assert.equal(textOf(nodes(app).find((node) => node.props?.["data-sale-total"] !== undefined)), "Total₵10.00");
});

// F1 (owner's phone, 28 Dec 2026): a Wholesale customer is chosen, then Distributor by hand. Ama may not buy there, so
// it is asked about (BUG FIX in PL-10); answered Keep, only the sale's level moves. The question closed the sheet.
const DIST = "0193a8c0-0000-7000-8000-000000000c02";
const draftCustomer = () => globalThis.__posSaleDraft.get().saleCustomer;
const tileWords = (app) => marked(app, "data-customer-tile")[0].props["aria-label"];
const search = (app) => nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel"));
async function pick(app, name) {
  search(app).props.onChange({ target: { value: name } });
  await app.settle();
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes(name)).props.onClick();
  await settled(app);
}
async function wholesaleThenDistributorByHand({ width } = {}) {
  await seedShop();
  await m.db.priceLevels.add({ id: DIST, name: "Distributor", isBase: false, sort: 2, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await m.db.customers.add({ id: "c-ama", name: "Ama", nameLower: "ama", phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, priceLevelId: WHOLE, createdAt: 1, updatedAt: 1, shopId });
  const app = await start({ width });
  const milo = (await m.db.products.toArray()).find((product) => product.name === "Milo");
  await m.db.itemPrices.add({ id: "p-milo-d", productId: milo.id, priceLevelId: DIST, pricePesewas: 900, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await settled(app);
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  await pick(app, "Ama");
  await addItem(app, "Milo");
  assert.deepEqual(told(cart()), [["Milo", 1000, WHOLE, "level"]]);
  await chooseLevel(app, 2);
  assert.match(app.text(), /Use Ama’s Wholesale prices\?/);
  await app.tap("Keep Distributor prices");
  await settled(app);
  assert.equal(marked(app, "data-customer-sheet").length, 0);
  return app;
}
async function onlyTheSaleMoved(app) {
  assert.deepEqual(draftCustomer(), { customerId: "c-ama", priceLevelId: DIST });
  assert.equal(tileWords(app), "Customer Ama, Selling at Distributor");
  assert.deepEqual(told(cart()), [["Milo", 900, DIST, "level"]]);
  assert.equal((await m.db.customers.get("c-ama")).priceLevelId, WHOLE, "the customer keeps their level");
  assert.equal((await m.db.outbox.toArray()).filter((row) => row.table === "customers").length, 0);
}

test("a level by hand moves only the sale: tag, lines, total and the saved sale, not the customer", async () => {
  const app = await wholesaleThenDistributorByHand();
  await onlyTheSaleMoved(app);
  assert.equal(tilePrices(app), "₵8.00 ₵9.00");
  assert.match(app.text(), /Next · ₵9\.00/);
  await addItem(app, "Sugar");
  assert.deepEqual(told(cart()), [["Milo", 900, DIST, "level"], ["Sugar", 800, DIST, "fallback"]]);
  assert.match(app.text(), /Next · ₵17\.00/);
  await app.payThroughReview("Cash");
  await settled(app);
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([sale.amountPesewas, sale.priceLevelId], [1700, DIST]);
  assert.deepEqual(JSON.parse(sale.items_json).map((line) => [line.unitPricePesewas, line.priceLevelId]), [[900, DIST], [800, DIST]]);
  assert.equal((await m.db.customers.get("c-ama")).priceLevelId, WHOLE);
});

test("the sale's own customer tapped in the sheet keeps the level chosen by hand, and so does Owe", async () => {
  const app = await wholesaleThenDistributorByHand();
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  await pick(app, "Ama");
  assert.equal(marked(app, "data-customer-sheet").length, 0, "the sheet closes");
  await onlyTheSaleMoved(app);
  assert.match(app.text(), /Next · ₵9\.00/);
  await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await app.tap("Next");
  await app.tap(/^Save/);
  await settled(app);
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([sale.amountPesewas, sale.priceLevelId], [900, DIST]);
  assert.equal((await m.db.customers.get("c-ama")).priceLevelId, WHOLE);
});

test("an item priced only after the sheet of 37 takes the level's rule", async () => {
  await seedShop();
  const app = await start();
  await m.products.createProduct({ name: "Salt" });
  await settled(app);
  await chooseLevel(app, 1);
  await addItem(app, "Salt");
  assert.equal(app.route, "HowMuchIsItem");
  for (const key of ["3"]) await app.tap(key);
  await app.tap(/^Save price$/);
  await settled(app);
  assert.deepEqual(told(cart()), [["Salt", 300, WHOLE, "fallback"]]);
});
