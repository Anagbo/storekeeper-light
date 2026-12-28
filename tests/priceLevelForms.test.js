import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on the item forms (40, 41): Other prices, on the real app. Phone, and the wide Items pane.
const BASE = { id: "level-base", name: null, isBase: true, sort: 0 };
const level = (id, name, sort, more = {}) => ({ id, name, isBase: false, sort, ...more });
const SAVE_FAILED = "The item could not be saved. No changes were committed. Try again.";

let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

// Records as a pull leaves them: nothing waits to be sent.
async function seedLevels(...levels) {
  await m.db.priceLevels.bulkAdd(levels.map((entry) => ({ archivedAt: null, createdAt: 1, updatedAt: 1, shopId, ...entry })));
}
async function seedPrices(...prices) {
  await m.db.itemPrices.bulkAdd(prices.map((entry) => ({ createdAt: 1, updatedAt: 1, deletedAt: null, shopId, ...entry })));
}
async function seedItem(more = {}) {
  const item = await m.products.createProduct({ name: "Milo", price: "12", cost: "9", ...more });
  await m.db.outbox.clear();
  return item;
}
// Wholesale (sort 1) and Distributor (sort 2), seeded the other way round.
const seedShop = () => seedLevels(BASE, level("d", "distributor", 2), level("w", "Wholesale", 1));

const elements = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => elements(app).filter((node) => node.props?.[mark] !== undefined);
const alerts = (app) => elements(app).filter((node) => node.props?.role === "alert").map((node) => textOf(node).trim());
const section = (app) => marked(app, "data-other-prices")[0];
const fields = (app) => marked(app, "data-level-price");
const inside = (node, type) => [...walk(node)].find((child) => child.type === type);
const input = (app, id) => inside(fields(app).find((node) => node.props["data-level-price"] === id), "input");
const shown = (app) => fields(app).map((node) => inside(node, "input").props.value);
const form = (app) => elements(app).find((node) => node.type === "form");

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function type(app, id, value) {
  input(app, id).props.onChange({ target: { value } });
  await app.settle();
}
async function save(app) {
  form(app).props.onSubmit({ preventDefault() {} });
  return settled(app);
}
async function openItem(item, { role = "owner", width } = {}) {
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  if (width) {
    await goTo(app, "MyItems");
    if (item) marked(app, "data-item-row").find((node) => node.props["data-item-row"] === item.id).props.onClick();
    await settled(app);
  } else {
    await goTo(app, item ? "EditItem" : "NewItem", item ? { itemId: item.id } : undefined);
  }
  await settled(app);
  return app;
}

const stored = async () => (await m.db.itemPrices.toArray()).sort((left, right) => left.priceLevelId.localeCompare(right.priceLevelId) || left.createdAt - right.createdAt);
const waiting = async (table) => (await m.db.outbox.toArray()).filter((row) => row.table === table);
const plain = (records) => records.map(({ productId, priceLevelId, pricePesewas, deletedAt }) => ({ productId, priceLevelId, pricePesewas, deletedAt }));

test("Other prices: one field for each active level besides the base, by sort, between Price and cost", async () => {
  await seedShop();
  await seedLevels(level("old", "Old", 3, { archivedAt: 5 }));
  const app = await openItem(await seedItem());
  assert.equal(textOf(inside(section(app), "h2")), "Other prices");
  assert.equal(textOf(marked(app, "data-other-prices-helper")[0]), "Empty means the Retail price.");
  assert.deepEqual(fields(app).map((node) => textOf(inside(node, "span")).trim()), ["Wholesale price", "Distributor price"]);
  assert.equal(input(app, "w").props["aria-label"], "Wholesale price, Ghana cedis");
  assert.doesNotMatch(marked(app, "data-other-prices-fields")[0].props.className, /grid-cols-2/, "the phone stacks them");
  const inputs = elements(app).filter((node) => node.type === "input").map((node) => node.props["aria-label"] ?? "").filter((label) => /cedis/.test(label));
  assert.deepEqual(inputs.map((label) => label.split(",")[0]), ["Selling price for one", "Wholesale price", "Distributor price", "What you paid for one"]);
});

test("a shop with one level has no section, and a save sends no level price", async () => {
  await seedLevels(BASE, level("old", "Old", 1, { archivedAt: 5 }));
  await seedPrices({ id: "p-old", productId: "other", priceLevelId: "old", pricePesewas: 5 });
  const item = await seedItem();
  const app = await openItem(item);
  assert.equal(section(app), undefined);
  await save(app);
  assert.deepEqual(await waiting("itemPrices"), []);
});

test("a salesperson who may add items sees no section and writes no level price", async () => {
  await seedShop();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson", capabilities: ["sell", "edit_items", "set_costs"], limits: {}, planId: "test" }, { replace: true });
  const app = await openItem(null, { role: null });
  assert.equal(section(app), undefined);
  assert.equal(elements(app).some((node) => /Wholesale|Distributor|Other prices/.test(textOf(node))), false);
});

test("another seller chosen on a shared phone sees no level price, as no cost", async () => {
  await seedShop();
  const item = await seedItem();
  await seedPrices({ id: "w1", productId: item.id, priceLevelId: "w", pricePesewas: 1000 });
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [{ userId: "s-kofi", name: "Kofi" }] });
  m.sellingAs.chooseSeller({ userId: "s-kofi", name: "Kofi" }, shopId);
  const app = await openItem(item, { role: "sellerWithEveryRight" });
  assert.equal(section(app), undefined);
  m.sellingAs.resetSellingAs();
});

test("prefill: the record changed last counts; removed, archived and 0 ones are not shown", async () => {
  await seedShop();
  await seedLevels(level("old", "Old", 3, { archivedAt: 5 }), level("t", "Trade", 4));
  const item = await seedItem();
  await seedPrices(
    { id: "w1", productId: item.id, priceLevelId: "w", pricePesewas: 900, updatedAt: 2 },
    { id: "w2", productId: item.id, priceLevelId: "w", pricePesewas: 1000, updatedAt: 9 },
    { id: "w3", productId: item.id, priceLevelId: "w", pricePesewas: 800, updatedAt: 20, deletedAt: 20 },
    { id: "d1", productId: item.id, priceLevelId: "d", pricePesewas: 0 },
    { id: "o1", productId: item.id, priceLevelId: "old", pricePesewas: 700 },
    { id: "x1", productId: "another", priceLevelId: "t", pricePesewas: 600 }
  );
  const app = await openItem(item);
  assert.deepEqual(shown(app), ["10.00", "", ""]);
});

test("a filled field saves one record and leaves the price and the cost alone", async () => {
  await seedShop();
  const item = await seedItem();
  const app = await openItem(item);
  await type(app, "w", "10.5");
  await save(app);
  assert.deepEqual(plain(await stored()), [{ productId: item.id, priceLevelId: "w", pricePesewas: 1050, deletedAt: null }]);
  assert.equal((await waiting("itemPrices")).length, 1);
  const saved = await m.db.products.get(item.id);
  assert.deepEqual([saved.defaultPricePesewas, saved.cost_price_pesewas], [1200, 900]);
});

test("a changed field updates the same record; emptied or 0 removes it; unchanged writes nothing", async () => {
  await seedShop();
  const item = await seedItem();
  await seedPrices(
    { id: "w1", productId: item.id, priceLevelId: "w", pricePesewas: 1000 },
    { id: "d1", productId: item.id, priceLevelId: "d", pricePesewas: 800 }
  );
  let app = await openItem(item);
  await type(app, "w", "10");
  await save(app);
  assert.deepEqual(await waiting("itemPrices"), [], "the same price again is no change");

  app = await openItem(item);
  await type(app, "w", "11");
  await save(app);
  let [distributor, wholesale] = await stored();
  assert.deepEqual([wholesale.id, wholesale.pricePesewas, wholesale.createdAt, wholesale.deletedAt], ["w1", 1100, 1, null]);
  assert.equal(distributor.updatedAt, 1, "the other one is not written");
  assert.deepEqual((await waiting("itemPrices")).map((row) => row.recordId), ["w1"]);

  app = await openItem(item);
  await type(app, "w", "");
  await type(app, "d", "0");
  await save(app);
  [distributor, wholesale] = await stored();
  assert.deepEqual([wholesale.id, wholesale.pricePesewas, typeof wholesale.deletedAt], ["w1", 1100, "number"]);
  assert.deepEqual([distributor.id, distributor.pricePesewas, typeof distributor.deletedAt], ["d1", 800, "number"]);
  assert.equal((await stored()).length, 2);
});

test("a pair with a removed record uses it again; an emptied field removes a second record too", async () => {
  await seedShop();
  const item = await seedItem();
  await seedPrices(
    { id: "w1", productId: item.id, priceLevelId: "w", pricePesewas: 1000, deletedAt: 3 },
    { id: "d1", productId: item.id, priceLevelId: "d", pricePesewas: 800, updatedAt: 2 },
    { id: "d2", productId: item.id, priceLevelId: "d", pricePesewas: 700, updatedAt: 3 }
  );
  const app = await openItem(item);
  assert.deepEqual(shown(app), ["", "7.00"]);
  await type(app, "w", "9");
  await type(app, "d", "");
  await save(app);
  const records = await stored();
  assert.deepEqual(records.map((record) => record.id).sort(), ["d1", "d2", "w1"]);
  const wholesale = records.find((record) => record.id === "w1");
  assert.deepEqual([wholesale.pricePesewas, wholesale.deletedAt, wholesale.createdAt], [900, null, 1]);
  assert.ok(records.filter((record) => record.priceLevelId === "d").every((record) => typeof record.deletedAt === "number"));
});

test("a new item's level prices are written after the item and point at it", async () => {
  await seedShop();
  const app = await openItem(null);
  elements(app).find((node) => node.type === "input" && node.props["data-person-name"] === undefined && node.props.maxLength === "80")
    .props.onChange({ target: { value: "Sugar" } });
  await app.settle();
  await type(app, "d", "6");
  await save(app);
  const [item] = await m.db.products.toArray();
  assert.equal(item.defaultPricePesewas, null);
  assert.deepEqual(plain(await stored()), [{ productId: item.id, priceLevelId: "d", pricePesewas: 600, deletedAt: null }]);
  const order = (await m.db.outbox.orderBy("opId").toArray()).map((row) => row.table).filter((table) => table !== "shop");
  assert.deepEqual(order, ["products", "itemPrices"]);
});

test("records of archived and unknown levels survive a save untouched", async () => {
  await seedShop();
  await seedLevels(level("old", "Old", 3, { archivedAt: 5 }));
  const item = await seedItem();
  const others = [
    { id: "o1", productId: item.id, priceLevelId: "old", pricePesewas: 700 },
    { id: "u1", productId: item.id, priceLevelId: "not-pulled", pricePesewas: 600 }
  ];
  await seedPrices(...others);
  const before = await m.db.itemPrices.bulkGet(["o1", "u1"]);
  const app = await openItem(item);
  await type(app, "w", "9");
  await save(app);
  assert.deepEqual(await m.db.itemPrices.bulkGet(["o1", "u1"]), before);
});

test("a save that fails shows the form's failed line and writes nothing", async () => {
  await seedShop();
  const item = await seedItem();
  const app = await openItem(item);
  await type(app, "w", "9");
  const full = () => { throw new Error("no room"); };
  m.db.itemPrices.hook("creating", full);
  const log = console.error;
  console.error = () => {};
  try {
    form(app).props.onSubmit({ preventDefault() {} });
    await app.settle();
  } finally {
    console.error = log;
    m.db.itemPrices.hook("creating").unsubscribe(full);
  }
  assert.deepEqual(alerts(app), [SAVE_FAILED]);
  assert.deepEqual([await stored(), await m.db.outbox.toArray()], [[], []]);
});

test("wide: two columns in the Items pane; after Save the fields show what was saved and Cancel drops typing", async () => {
  await seedShop();
  const item = await seedItem();
  const app = await openItem(item, { width: 1024 });
  assert.equal(textOf(inside(section(app), "h3")), "Other prices");
  assert.match(marked(app, "data-other-prices-fields")[0].props.className, /grid grid-cols-2/);
  const cancel = () => marked(app, "data-cancel-item")[0];
  assert.equal(cancel().props.disabled, true);
  await type(app, "w", "9.5");
  assert.equal(cancel().props.disabled, false, "a typed level price is a change");
  cancel().props.onClick();
  await app.settle();
  assert.deepEqual(shown(app), ["", ""]);
  await type(app, "w", "9.5");
  await save(app);
  assert.deepEqual(shown(app), ["9.50", ""]);
  assert.equal(textOf(marked(app, "data-items-saved")[0]), "Saved");
  assert.equal(cancel().props.disabled, true);
});
