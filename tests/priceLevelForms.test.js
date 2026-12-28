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
  assert.equal(marked(app, "data-other-prices-fields")[0].props.className, "other-prices-half", "the phone: two half columns (styles.css)");
  const inputs = elements(app).filter((node) => node.type === "input").map((node) => node.props["aria-label"] ?? "").filter((label) => /cedis/.test(label));
  assert.deepEqual(inputs.map((label) => label.replace(/, Ghana cedis$/, "")), ["Selling price for one (Retail, default)", "Wholesale price", "Distributor price", "What you paid for one"]);
  assert.equal(priceTitle(app), "Selling price for one (Retail, default)");
});

// The form's own price: with Other prices shown its label names the base level, in the grey of "(optional)".
const priceTitle = (app) => textOf(marked(app, "data-price-title")[0]).replace(/\s+/g, " ").trim();
const priceAriaLabels = (app) => elements(app).filter((node) => node.type === "input" && /^Selling price/.test(node.props["aria-label"] ?? "")).map((node) => node.props["aria-label"]);
function assertPlainPriceLabel(app) {
  assert.equal(priceTitle(app), "Selling price for one");
  assert.deepEqual(priceAriaLabels(app), ["Selling price for one, Ghana cedis"]);
}

test("a shop with one level has no section, and a save sends no level price", async () => {
  await seedLevels(BASE, level("old", "Old", 1, { archivedAt: 5 }));
  await seedPrices({ id: "p-old", productId: "other", priceLevelId: "old", pricePesewas: 5 });
  const item = await seedItem();
  const app = await openItem(item);
  assert.equal(section(app), undefined);
  assertPlainPriceLabel(app);
  await save(app);
  assert.deepEqual(await waiting("itemPrices"), []);
});

test("a salesperson who may add items sees no section and writes no level price", async () => {
  await seedShop();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson", capabilities: ["sell", "edit_items", "set_costs"], limits: {}, planId: "test" }, { replace: true });
  const app = await openItem(null, { role: null });
  assert.equal(section(app), undefined);
  assertPlainPriceLabel(app);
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
  assertPlainPriceLabel(app);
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

// The form's own price field, and what the level fields and the cost field show while empty.
const priceInput = (app) => elements(app).find((node) => node.type === "input" && /^Selling price/.test(node.props["aria-label"] ?? ""));
const costInput = (app) => elements(app).find((node) => node.type === "input" && /^What you paid/.test(node.props["aria-label"] ?? ""));
const hints = (app) => fields(app).map((node) => inside(node, "input").props.placeholder);

for (const width of [undefined, 1280]) {
  test(`${width ?? "phone"}: an empty level field shows the Retail price as its placeholder, live, and stores nothing`, async () => {
    await seedShop();
    const item = await seedItem();
    const app = await openItem(item, { width });
    assert.deepEqual(hints(app), ["12.00", "12.00"]);
    assert.equal(costInput(app).props.placeholder, "0.00");

    priceInput(app).props.onChange({ target: { value: "15.5" } });
    await app.settle();
    assert.deepEqual(hints(app), ["15.50", "15.50"], "it follows while the price is typed");
    assert.deepEqual(shown(app), ["", ""], "a placeholder is no value");

    await save(app);
    assert.deepEqual(await stored(), []);
    assert.deepEqual(await waiting("itemPrices"), []);
    assert.equal((await m.db.products.get(item.id)).defaultPricePesewas, 1550);
  });
}

test("New item: 0.00 until there is a Retail price; a typed 0 is no price and the placeholder comes back", async () => {
  await seedShop();
  const fresh = await openItem(null);
  assert.deepEqual(hints(fresh), ["0.00", "0.00"]);
  priceInput(fresh).props.onChange({ target: { value: "8" } });
  await fresh.settle();
  assert.deepEqual(hints(fresh), ["8.00", "8.00"]);

  const item = await seedItem();
  const app = await openItem(item, { width: 1280 });
  await type(app, "w", "0");
  await save(app);
  assert.deepEqual(await stored(), []);
  assert.deepEqual([shown(app)[0], hints(app)[0]], ["", "12.00"]);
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

// --- The customer forms: Price levels on 34 New person and on Edit contact (design section 13).

const choices = (app) => marked(app, "data-price-level-choice");
const starts = (app) => marked(app, "data-price-level-start");
const names = (nodes) => nodes.map((node) => textOf(node).trim());
const pressed = (nodes) => names(nodes.filter((node) => node.props["aria-pressed"] === true));
const chosen = (app) => pressed(choices(app));
// A tap on a level's tick.
async function choose(app, name) {
  choices(app).find((node) => textOf(node).trim() === name).props.onClick();
  await app.settle();
}
async function startAt(app, name) {
  starts(app).find((node) => textOf(node).trim() === name).props.onClick();
  await app.settle();
}
const nameInput = (app) => elements(app).find((node) => node.type === "input" && node.props["data-person-name"] !== undefined);
const theCustomer = async () => (await m.db.customers.toArray())[0];

// 34, from Owed > Add debt > New person, with the name typed.
async function toNewPerson(role = "owner") {
  const app = await openAs(m, shopId, role);
  app.restoreConsole();
  await goTo(app, "NewPerson", { manualDebt: true });
  await settled(app);
  nameInput(app).props.onChange({ target: { value: "Ama" } });
  await app.settle();
  return app;
}
// 34 > 53 > 18 > Save.
async function saveDebt(app) {
  form(app).props.onSubmit({ preventDefault() {} });
  await app.settle();
  await app.keys(["2", "5"]);
  elements(app).find((node) => node.type === "input" && node.props.placeholder === "What for?").props.onChange({ target: { value: "Rice" } });
  await app.settle();
  await app.tap(/^Next/);
  await app.tap(/Save/);
  await settled(app);
}

// A person who owes, then their page with Edit contact open.
async function seedPerson(priceLevelId) {
  const { customer, debt } = await m.debtLedger.recordManualDebt({ name: "Ama", amountPesewas: 500, customerPriceLevelId: priceLevelId });
  await m.db.outbox.clear();
  return { customerId: customer.id, customerName: customer.name, debtId: debt.id };
}
async function editContact(person, role = "owner") {
  const app = await openAs(m, shopId, role);
  app.restoreConsole();
  await goTo(app, "DebtorDetail", { ...person, editContact: true });
  await settled(app);
  return app;
}
const saveContact = async (app) => {
  elements(app).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settled(app);
};
// The level fields sent with the customer's changes: none when the level was not written.
const levelWrites = async () => (await waiting("customers")).filter((row) => row.fields.includes("priceLevelId")).length;

test("New person: a tick for each level besides the base, none ticked; the ticked one is saved on the person", async () => {
  await seedShop();
  const app = await toNewPerson();
  assert.equal(textOf(marked(app, "data-customer-price-level")[0]).startsWith("Price levelsEveryone can buy at Retail."), true);
  assert.deepEqual(names(choices(app)), ["Wholesale", "Distributor"]);
  assert.deepEqual(chosen(app), []);
  assert.ok(choices(app).every((node) => node.props["aria-pressed"] === false));
  await choose(app, "Wholesale");
  assert.deepEqual(chosen(app), ["Wholesale"]);
  assert.equal(starts(app).length, 0, "one ticked: no second question");
  await saveDebt(app);
  const saved = await theCustomer();
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["w", ["w"]]);
  assert.equal(await levelWrites(), 1);
});

test("New person: nothing ticked saves the base level and an empty list; the ticks survive Back from 53", async () => {
  await seedShop();
  let app = await toNewPerson();
  await saveDebt(app);
  let saved = await theCustomer();
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["level-base", []]);

  await m.db.customers.clear();
  await m.db.debts.clear();
  app = await toNewPerson();
  await choose(app, "Distributor");
  await choose(app, "Wholesale");
  await startAt(app, "Distributor");
  form(app).props.onSubmit({ preventDefault() {} });
  await app.settle();
  await app.phoneBack();
  await settled(app);
  assert.deepEqual(chosen(app), ["Wholesale", "Distributor"]);
  assert.deepEqual(pressed(starts(app)), ["Distributor"]);
});

test("two or more ticked: Sales start at; the start stays, and unticking it moves it to the first one left", async () => {
  await seedShop();
  await seedLevels(level("t", "Trade", 4));
  const person = await seedPerson();
  let app = await editContact(person);
  assert.equal(starts(app).length, 0);
  await choose(app, "Distributor");
  await choose(app, "Wholesale");
  assert.match(textOf(marked(app, "data-customer-price-level")[0]), /Sales start at/);
  assert.deepEqual(names(starts(app)), ["Wholesale", "Distributor"], "the ticked ones, in order");
  assert.deepEqual(pressed(starts(app)), ["Distributor"], "the level that was the start stays it");
  await choose(app, "Trade");
  assert.deepEqual(pressed(starts(app)), ["Distributor"]);
  await choose(app, "Distributor");
  assert.deepEqual(pressed(starts(app)), ["Wholesale"]);
  await startAt(app, "Trade");
  await saveContact(app);
  const saved = await theCustomer();
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["t", ["w", "t"]]);

  app = await editContact(person);
  assert.deepEqual(chosen(app), ["Wholesale", "Trade"]);
  assert.deepEqual(pressed(starts(app)), ["Trade"]);
  await choose(app, "Wholesale");
  await choose(app, "Trade");
  await saveContact(app);
  const none = await theCustomer();
  assert.deepEqual([none.priceLevelId, none.allowedPriceLevelIds], ["level-base", []]);
});

test("Edit contact: an archived level ticks nothing and is not rewritten; a tick is saved; an archived id stays listed", async () => {
  await seedShop();
  await seedLevels(level("old", "Old", 3, { archivedAt: 5 }));
  const person = await seedPerson("old");
  let app = await editContact(person);
  assert.deepEqual(names(choices(app)), ["Wholesale", "Distributor"]);
  assert.deepEqual(chosen(app), []);
  await saveContact(app);
  let saved = await theCustomer();
  assert.equal(saved.priceLevelId, "old");
  assert.equal("allowedPriceLevelIds" in saved, false);
  assert.equal(await levelWrites(), 0);

  await m.db.customers.update(person.customerId, { allowedPriceLevelIds: ["old"] });
  app = await editContact(person);
  await choose(app, "Wholesale");
  await saveContact(app);
  saved = await theCustomer();
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["w", ["w", "old"]]);
  assert.equal(await levelWrites(), 1);

  app = await editContact(person);
  assert.deepEqual(chosen(app), ["Wholesale"]);
  await choose(app, "Wholesale");
  await saveContact(app);
  saved = await theCustomer();
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["level-base", ["old"]]);
});

test("a salesperson sees no Price level, and saving a person keeps the stored one", async () => {
  await seedShop();
  const person = await seedPerson("w");
  const app = await editContact(person, "salesperson");
  assert.equal(choices(app).length, 0);
  const phone = elements(app).find((node) => node.type === "input" && node.props.maxLength === "30");
  phone.props.onChange({ target: { value: "0241112223" } });
  await app.settle();
  await saveContact(app);
  const saved = await theCustomer();
  assert.equal(saved.priceLevelId, "w");
  assert.match(saved.phone, /241112223$/);
  assert.equal(await levelWrites(), 0);
  await goTo(app, "NewPerson", { amountPesewas: 500 });
  await settled(app);
  assert.equal(choices(app).length, 0);
});

test("a one-level shop has no Price level field, and a new person has no level", async () => {
  await seedLevels(BASE);
  const app = await toNewPerson();
  assert.equal(marked(app, "data-customer-price-level").length, 0);
  await saveDebt(app);
  assert.equal((await theCustomer()).priceLevelId, undefined);
});

test("one level besides the base and no base record yet: Other prices and Price level show, and the base stores nothing", async () => {
  await seedLevels(level("w", "Wholesale", 1));
  const item = await openItem(await seedItem());
  assert.deepEqual(fields(item).map((node) => textOf(inside(node, "span")).trim()), ["Wholesale price"]);

  const app = await toNewPerson();
  assert.deepEqual(names(choices(app)), ["Wholesale"]);
  assert.deepEqual(chosen(app), []);
  await saveDebt(app);
  assert.equal((await theCustomer()).priceLevelId, undefined);
});

test("the customers list tags only a level other than the base, and the row's name says it", async () => {
  await seedShop();
  await seedLevels(level("old", "Old", 3, { archivedAt: 5 }));
  for (const [name, priceLevelId] of [["Ama", "w"], ["Kofi", "level-base"], ["Yaw", "old"], ["Esi", undefined]]) {
    await m.debtLedger.recordManualDebt({ name, amountPesewas: 500, customerPriceLevelId: priceLevelId });
  }
  for (const width of [undefined, 1024]) {
    const app = await openAs(m, shopId, "owner", { width });
    app.restoreConsole();
    await goTo(app, "PeopleWhoOweYou");
    await settled(app);
    const row = (name) => marked(app, "data-owed-person").find((node) => textOf(node).includes(name));
    const tags = (name) => [...walk(row(name))].filter((node) => node.props?.["data-price-level-tag"] !== undefined);
    const opener = (name) => [...walk(row(name))].find((node) => node.type === "button" && /^Open /.test(node.props["aria-label"] ?? ""));
    assert.deepEqual(["Ama", "Kofi", "Yaw", "Esi"].map((name) => tags(name).length), [1, 0, 0, 0], `width ${width ?? "phone"}`);
    assert.equal(textOf(tags("Ama")[0]).trim(), "Wholesale");
    // The pale look (owner 28 Dec 2026): the due tag stands out first.
    assert.equal(tags("Ama")[0].props["data-selected"], "false");
    assert.match(opener("Ama").props["aria-label"], /, Wholesale$/);
    assert.doesNotMatch(opener("Kofi").props["aria-label"], /,/);
  }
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
