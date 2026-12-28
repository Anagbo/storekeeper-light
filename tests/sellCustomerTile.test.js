import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on Sell, part 1: the customer tile on 20, its sheet, and Review and pay's Owe step with the customer
// already chosen. No price changes anywhere in this part.
const BASE = { id: "level-base", name: null, isBase: true, sort: 0 };
const level = (id, name, sort, more = {}) => ({ id, name, isBase: false, sort, ...more });

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
});

async function seedLevels(...levels) {
  await m.db.priceLevels.bulkAdd(levels.map((entry) => ({ archivedAt: null, createdAt: 1, updatedAt: 1, shopId, ...entry })));
}
const seedShop = () => seedLevels(BASE, level("w", "Wholesale", 1), level("d", "distributor", 2));
async function seedCustomer(id, name, priceLevelId, more = {}) {
  await m.db.customers.add({ id, name, nameLower: name.toLowerCase(), phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, ...(priceLevelId && { priceLevelId }), ...more });
}

const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const inside = (node, mark) => [...walk(node)].find((child) => typeof child.type === "string" && child.props?.[mark] !== undefined);
const tile = (app) => marked(app, "data-customer-tile")[0];
const tileName = (app) => tile(app).props["aria-label"];
const sheet = (app) => marked(app, "data-customer-sheet")[0];
const levelRows = (app) => marked(app, "data-sale-level");
const said = (app) => textOf(marked(app, "data-sale-said")[0]);
const draft = () => globalThis.__posSaleDraft.get().saleCustomer ?? {};

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function start({ role = "owner", width } = {}) {
  await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  await m.db.outbox.clear();
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await settled(app);
  return settled(app);
}
// The sheet's file and its customers arrive; no query is asked again while it is open.
async function openSheet(app) {
  tile(app).props.onClick();
  await app.settle();
  return app.settle();
}
// A person's row in the picker: found by search, as a person who owes nothing is.
async function pick(app, name) {
  const search = nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel"));
  search.props.onChange({ target: { value: name } });
  await app.settle();
  const row = nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && textOf(node).includes(name) && node.props["data-sale-level"] === undefined);
  assert.ok(row, `${name} in the picker: ${app.text()}`);
  row.props.onClick();
  await app.settle();
}
async function addMilo(app) {
  marked(app, "data-item-tile")[0].props.onClick();
  await settled(app);
}

test("the tile: only with two or more levels, on Items and never on the Amount tab", async () => {
  await seedLevels(BASE, level("old", "Old", 1, { archivedAt: 5 }));
  let app = await start();
  assert.equal(app.route, "SellWithItems");
  assert.equal(tile(app), undefined, "one level: no tile");

  await seedLevels(level("w", "Wholesale", 2));
  await settled(app);
  assert.equal(tileName(app), "Customer, Selling at Retail");
  await app.tap("Sell by amount");
  await settled(app);
  assert.equal(app.route, "Sell");
  assert.equal(tile(app), undefined, "no tile on the Amount tab");
});

test("the empty Items state (no item yet) has the tile too, and none in a shop with one level", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await settled(app);
  await app.tap("Sell with items");
  await settled(app);
  assert.equal(app.route, "SellWithItems");
  assert.match(app.text(), /You have no items yet/);
  assert.equal(tile(app), undefined, "one level: no tile");

  await seedShop();
  await settled(app);
  assert.equal(tileName(app), "Customer, Selling at Retail");
});

test("the tile's words and looks: plain at the base, selected with the dark tag at another level", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  await seedCustomer("c-kofi", "Kofi");
  const app = await start();
  const tag = () => inside(tile(app), "data-price-level-tag") ?? [...walk(tile(app))].find((node) => node.type?.name === "PriceLevelTag");
  assert.equal(tile(app).props["data-level-look"], "base");
  assert.equal(textOf(inside(tile(app), "data-tile-customer")), "Customer");
  assert.equal(tag().props.selected ?? tag().props["data-selected"] === "true", false);

  await openSheet(app);
  await pick(app, "Ama");
  assert.equal(sheet(app), undefined, "choosing a customer closes the sheet");
  assert.equal(tileName(app), "Customer Ama, Selling at Wholesale");
  assert.equal(tile(app).props["data-level-look"], "other");
  assert.match(tile(app).props.className, /border-primary bg-light-tab/);
  assert.equal(said(app), "Selling at Wholesale prices for Ama.");
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" });

  await openSheet(app);
  await pick(app, "Kofi");
  assert.equal(tileName(app), "Customer Kofi, Selling at Retail");
  assert.equal(tile(app).props["data-level-look"], "base");
  assert.equal(said(app), "Selling at Retail prices for Kofi.");
});

test("the sheet: levels first; a level changes only the level and keeps it open; Remove keeps the level", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start();
  await openSheet(app);
  assert.equal(tile(app).props["aria-expanded"], true);
  assert.deepEqual(levelRows(app).map((row) => textOf(row).trim()), ["Retail", "Wholesale", "Distributor"]);
  assert.equal(marked(app, "data-sale-levels")[0].props["aria-label"], "Selling at Retail");
  assert.deepEqual(levelRows(app).map((row) => row.props["aria-pressed"]), [true, false, false]);

  levelRows(app)[2].props.onClick();
  await app.settle();
  assert.ok(sheet(app), "the sheet stays open");
  assert.equal(textOf(marked(app, "data-level-said")[0]), "Selling at Distributor");
  assert.deepEqual(levelRows(app).map((row) => row.props["aria-pressed"]), [false, false, true]);
  assert.deepEqual(draft(), { priceLevelId: "d" });
  assert.equal(tileName(app), "Customer, Selling at Distributor");

  // The level was set by hand, so a customer at another one is asked about (PL-7 F2).
  await pick(app, "Ama");
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "d" });
  await app.tap("Use Wholesale prices");
  await app.settle();
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" });
  await openSheet(app);
  const remove = marked(app, "data-remove-customer")[0] ?? [...walk(app.view.tree)].find((node) => node.props?.["data-remove-customer"] !== undefined);
  assert.equal(textOf(remove).trim(), "Remove Ama");
  remove.props.onClick();
  await app.settle();
  assert.deepEqual(draft(), { priceLevelId: "w" }, "the level stays");
  assert.equal(tileName(app), "Customer, Selling at Wholesale");
});

test("the phone's Back closes the sheet and leaves Sell", async () => {
  await seedShop();
  const app = await start();
  await openSheet(app);
  assert.ok(sheet(app));
  await app.phoneBack();
  await settled(app);
  assert.equal(sheet(app), undefined);
  assert.equal(app.route, "SellWithItems");
});

test("a salesperson sees no level rows, only the picker; the tag is still drawn", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start({ role: "salesperson" });
  await openSheet(app);
  assert.equal(levelRows(app).length, 0);
  await pick(app, "Ama");
  assert.equal(tileName(app), "Customer Ama, Selling at Wholesale");
});

test("New person in the sheet saves the person and chooses them", async () => {
  await seedShop();
  const app = await start();
  await openSheet(app);
  await app.tap(/New person$/);
  const nameInput = nodes(app).find((node) => node.type === "input" && node.props["data-person-name"] !== undefined) ??
    [...walk(app.view.tree)].find((node) => node.props?.["data-person-name"] !== undefined);
  nameInput.props.onChange({ target: { value: "esi" } });
  await app.settle();
  marked(app, "data-customer-price-level");
  [...walk(app.view.tree)].find((node) => node.props?.["data-price-level-choice"] === "w").props.onClick();
  await app.settle();
  nodes(app).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settled(app);
  const [saved] = await m.db.customers.toArray();
  assert.deepEqual([saved.name, saved.priceLevelId], ["Esi", "w"]);
  assert.equal(sheet(app), undefined);
  assert.deepEqual(draft(), { customerId: saved.id, priceLevelId: "w" });
  assert.equal(said(app), "Selling at Wholesale prices for Esi.");
  assert.equal((await m.db.outbox.toArray()).filter((row) => row.table === "customers").length, 1);
});

// 55, Owe, Next: the customer step of a credit sale.
async function toOwe(app) {
  await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
}
const pickerRows = (app) => nodes(app).filter((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && marked(app, "data-person-name").some((name) => [...walk(node)].includes(name)));
const chosenRows = (app) => pickerRows(app).filter((node) => node.props["aria-pressed"] === true).map((node) => textOf(node));
const next = (app) => app.button("Next");

async function sellToAma(app) {
  await openSheet(app);
  await pick(app, "Ama");
  await addMilo(app);
}

test("Owe opens with the sale's customer already chosen, also one who owes nothing, and saves as before", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start();
  await sellToAma(app);
  await toOwe(app);
  assert.equal(chosenRows(app).length, 1);
  assert.match(chosenRows(app)[0], /Ama/);
  assert.equal(next(app).props.disabled, false);
  await app.tap("Next");
  await app.tap(/^Save/);
  await settled(app);
  const [debt] = await m.db.debts.toArray();
  assert.equal(debt.customerId, "c-ama");
  const [saleRecord] = (await m.db.transactions.toArray()).filter((row) => row.amountPesewas === 1200);
  assert.equal(saleRecord.priceLevelId, "w", "the sale keeps its level");
  assert.deepEqual(draft(), {}, "the saved credit sale ends the draft");
});

test("another pick on Owe becomes the sale's customer and level", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  await seedCustomer("c-kofi", "Kofi");
  const app = await start();
  await sellToAma(app);
  await toOwe(app);
  await pick(app, "Kofi");
  // Kofi buys at another level than the sale's, so 17 asks first (PL-5b).
  await app.tap("Use Retail prices");
  await app.settle();
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "level-base" });
  assert.match(chosenRows(app)[0], /Kofi/);
});

test("with no customer on the draft Owe is as before: nothing chosen, and a pick at the sale's level is not put on the draft", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama");
  const app = await start();
  await addMilo(app);
  await toOwe(app);
  assert.equal(chosenRows(app).length, 0);
  assert.equal(next(app).props.disabled, true);
  await pick(app, "Ama");
  assert.deepEqual(draft(), {});
});

test("a sale to a customer at another level takes the level's prices", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start();
  const [milo] = await m.db.products.toArray();
  await m.db.itemPrices.add({ id: "p-w", productId: milo.id, priceLevelId: "w", pricePesewas: 500, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await settled(app);
  await sellToAma(app);
  assert.equal(marked(app, "data-tile-price").map(textOf).join(), "₵5.00");
  await app.payThroughReview("Cash");
  await settled(app);
  const [saleRecord] = await m.db.transactions.toArray();
  assert.equal(saleRecord.amountPesewas, 500);
  assert.equal(saleRecord.priceLevelId, "w");
  assert.deepEqual(JSON.parse(saleRecord.items_json).map((line) => [line.unitPricePesewas, line.total_amount, line.priceLevelId, line.priceSource]), [[500, 500, "w", "level"]]);
});

test("the sheet without a search: five at most, those at another level first, then by name, under no heading", async () => {
  await seedShop();
  for (const [id, name, levelId] of [["c-a", "Abena"], ["c-b", "Baaba"], ["c-c", "Coffie"], ["c-d", "Dzifa"], ["c-e", "Efua"], ["c-y", "Yaw", "w"], ["c-z", "Zanele", "d"]]) {
    await seedCustomer(id, name, levelId);
  }
  const app = await start();
  await openSheet(app);
  const names = () => nodes(app).filter((node) => node.props?.["data-person-name"] !== undefined).map(textOf);
  const heading = new RegExp(`${m.posText("credit.topDebtors")}|${m.posText("credit.searchResults")}`);
  assert.deepEqual(names(), ["Yaw", "Zanele", "Abena", "Baaba", "Coffie"]);
  assert.doesNotMatch(textOf(sheet(app)), heading);

  // A customer outside the five is pinned first; five stay.
  await pick(app, "Efua");
  await openSheet(app);
  assert.deepEqual(names(), ["Efua", "Yaw", "Zanele", "Abena", "Baaba"]);

  nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel")).props.onChange({ target: { value: "a" } });
  await app.settle();
  assert.ok(names().length > 5, "a search finds as before");
  assert.match(textOf(sheet(app)), new RegExp(m.posText("credit.searchResults")));
});

test("a shop with no saved customers: the sheet says so, and 17 keeps its own line", async () => {
  await seedShop();
  const app = await start();
  await openSheet(app);
  assert.match(textOf(sheet(app)), /No customers yet\. Add a new person to continue\./);
  assert.doesNotMatch(textOf(sheet(app)), /No existing debtors yet/);
  await app.phoneBack();
  await settled(app);

  await addMilo(app);
  await toOwe(app);
  assert.match(app.text(), /No existing debtors yet\. Add a new person to continue\./);
  assert.doesNotMatch(app.text(), /No customers yet/);
});

test("wide: the tile is first in This sale; Enter records nothing while its dialog is open", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start({ width: 1024 });
  await addMilo(app);
  const pane = nodes(app).find((node) => node.type === "section" && node.props["aria-labelledby"] === "this-sale");
  const first = [...walk(pane)].find((node) => node !== pane && typeof node.type === "string");
  assert.notEqual(first.props["data-customer-tile"], undefined, "the tile is the pane's first element");

  await openSheet(app);
  assert.equal(marked(app, "data-wide-dialog").length, 1);
  assert.equal(levelRows(app)[0].props.autoFocus, true, "focus starts on the levels");
  for (const listener of globalThis.window.__listeners.keydown ?? []) listener({ key: "Enter", target: null, preventDefault() {} });
  await app.settle();
  assert.equal(await m.db.transactions.count(), 0);
  await pick(app, "Ama");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  assert.equal(tileName(app), "Customer Ama, Selling at Wholesale");
});

// PL-7 F3: the wide dialog's columns. The people column holds the search, Remove under it, the people and New person.
test("wide: levels and people in two columns of the large dialog; without the capability one column until a customer with a level of their own", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  for (const [role, two] of [["owner", true], ["salesperson", false]]) {
    globalThis.__posSaleDraft.reset();
    const app = role === "owner" ? await start({ width: 1024 }) : await openAs(m, shopId, role, { width: 1024 });
    app.restoreConsole();
    await settled(app);
    await settled(app);
    await openSheet(app);
    const dialog = () => marked(app, "data-wide-dialog")[0];
    assert.equal(/w-\[720px\]/.test(dialog().props.className), two, role);
    assert.equal(marked(app, "data-customer-levels-column").length, two ? 1 : 0, role);
    assert.equal(marked(app, "data-customer-people-column").length, 1, role);
    await pick(app, "Ama");
    await openSheet(app);
    // Ama may buy at Wholesale, so both now have level rows.
    assert.equal(/w-\[720px\]/.test(dialog().props.className), true, `${role}, with Ama`);
    assert.deepEqual(levelRows(app).map((node) => textOf(node).trim()), role === "owner" ? ["Retail", "Wholesale", "Distributor"] : ["Retail", "Wholesale"], role);
    const column = marked(app, "data-customer-people-column")[0];
    // PosSecondaryButton is a component here: its own node carries the mark.
    const marks = [...walk(column)].filter((node) => typeof node.type === "string" &&
      (node.type === "input" || node.type === "button" || node.props["data-people-scroll"] !== undefined))
      .map((node) => (node.type === "input" ? "search" : node.props["data-edit-sale-customer"] !== undefined ? "edit" : node.props["data-remove-customer"] !== undefined ? "remove" : node.props["data-people-scroll"] !== undefined ? "people" : textOf(node).trim()));
    assert.deepEqual(marks.slice(0, 4), ["search", "edit", "remove", "people"], role);
    assert.match(marks.at(-1), /New person$/, role);
    await app.phoneBack();
    await settled(app);
  }
});

test("a level archived under a draft shows as Retail and stays stored; the choice is kept in memory only, so a reload drops it", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start();
  await openSheet(app);
  await pick(app, "Ama");
  assert.equal(tileName(app), "Customer Ama, Selling at Wholesale");

  await m.db.priceLevels.update("w", { archivedAt: 9 });
  await settled(app);
  assert.equal(tileName(app), "Customer Ama, Selling at Retail");
  assert.equal(tile(app).props["data-level-look"], "base");
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" }, "the stored value is not rewritten");

  const stored = JSON.stringify([await m.db.meta.toArray(), await m.db.outbox.toArray(), globalThis.localStorage ?? null, globalThis.sessionStorage ?? null]);
  assert.doesNotMatch(stored, /c-ama|priceLevelId/);
});

test("the draft keeps the customer through a trip away and back; a saved sale and Leave end it", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", "w");
  const app = await start();
  await openSheet(app);
  await pick(app, "Ama");
  await addMilo(app);
  await app.tab("Money");
  await app.tab("Sell");
  await settled(app);
  assert.equal(tileName(app), "Customer Ama, Selling at Wholesale");

  await app.payThroughReview("Cash");
  await settled(app);
  assert.deepEqual(draft(), {}, "the saved sale ends it");
  assert.equal(tileName(app), "Customer, Selling at Retail");
});
