import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// The Sell customer sheet (design section 13): the level rows by capability, the loophole, Edit contact, and money
// already entered. Milo is 12 at Retail, 10 at Wholesale, 8 at Distributor.
const BASE = "level-base";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
  // The phone's Back handlers are one list for the whole process: an earlier test's open sheet would take the Back.
  globalThis.__posBrowserBack?.handlers.splice(0);
});

const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const draft = () => globalThis.__posSaleDraft.get().saleCustomer ?? {};
const setBy = () => globalThis.__posSaleDraft.get().saleLevelOrigin?.by ?? "default";
const prices = () => (globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? []).map((line) => line.unitPricePesewas);
const sheet = (app) => marked(app, "data-customer-sheet")[0];
const rows = (app) => marked(app, "data-sale-level");
const rowNames = (app) => rows(app).map((node) => textOf(node).trim());
const questions = (app) => nodes(app).filter((node) => node.props?.role === "alertdialog").length;
const editor = (app) => marked(app, "data-sale-contact")[0];
// The two buttons are components: the node that carries the mark is found by it, whatever its type.
const action = (app, mark) => [...walk(app.view.tree)].find((node) => node.props?.[mark] !== undefined && typeof node.props.onClick === "function");

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function person(id, name, priceLevelId, more = {}) {
  await m.db.customers.add({ id, name, nameLower: name.toLowerCase(), phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, ...(priceLevelId && { priceLevelId }), ...more });
}
async function start({ role = "owner", width } = {}) {
  await m.db.priceLevels.bulkAdd([level(BASE, null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2)]);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  for (const [id, priceLevelId, pricePesewas] of [["p-w", "w", 1000], ["p-d", "d", 800]]) {
    await m.db.itemPrices.add({ id, productId: milo.id, priceLevelId, pricePesewas, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  }
  await person("c-ama", "Ama", "w", { allowedPriceLevelIds: ["w", "d"] });
  await person("c-kofi", "Kofi");
  await person("c-esi", "Esi", "w");
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await settled(app);
  await settled(app);
  return app;
}
async function addMilo(app) {
  nodes(app).find((node) => node.props?.["data-item-tile"] === "Milo").props.onClick();
  await settled(app);
}
async function openSheet(app) {
  if (sheet(app)) return;
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
}
async function closeSheet(app) {
  await app.phoneBack();
  await settled(app);
}
async function pick(app, name) {
  await openSheet(app);
  nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel")).props.onChange({ target: { value: name } });
  await app.settle();
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes(name)).props.onClick();
  await settled(app);
}
async function remove(app) {
  await openSheet(app);
  action(app, "data-remove-customer").props.onClick();
  await settled(app);
}
async function row(app, name) {
  await openSheet(app);
  const wanted = () => rows(app).find((node) => textOf(node).trim() === name);
  // Tapping the ticked level changes nothing, so to set that one by hand another is taken first.
  if (wanted().props["aria-pressed"]) {
    rows(app).find((node) => !node.props["aria-pressed"]).props.onClick();
    await settled(app);
  }
  wanted().props.onClick();
  await settled(app);
}
// While the form is open nothing is re-read (in this harness that would draw the sheet again): settle only.
async function quiet(app) {
  await app.settle();
  return app.settle();
}
async function openEditor(app) {
  await openSheet(app);
  action(app, "data-edit-sale-customer").props.onClick({ currentTarget: { focus() {} } });
  await quiet(app);
}
async function tick(app, mark, id) {
  [...walk(app.view.tree)].find((node) => node.props?.[mark] === id && typeof node.props.onClick === "function").props.onClick();
  await quiet(app);
}
async function saveContact(app) {
  nodes(app).find((node) => node.type === "form" && node.props["data-customer-form"] !== undefined).props.onSubmit({ preventDefault() {} });
  await quiet(app);
  await quiet(app);
}

test("without change_sale_price_level: no rows without a customer or for a retail one, else the base and theirs", async () => {
  const app = await start({ role: "salesperson" });
  await addMilo(app);
  await openSheet(app);
  assert.deepEqual(rowNames(app), []);
  await pick(app, "Kofi");
  await openSheet(app);
  assert.deepEqual(rowNames(app), []);
  await pick(app, "Ama");
  await openSheet(app);
  assert.deepEqual(rowNames(app), ["Retail", "Wholesale", "Distributor"]);
  assert.equal(marked(app, "data-money-received").length, 0, "no money held, no reason line");
  await pick(app, "Ama");
  await openSheet(app);
  await closeSheet(app);
  await pick(app, "Esi");
  await openSheet(app);
  assert.deepEqual(rowNames(app), ["Retail", "Wholesale"]);

  await row(app, "Retail");
  assert.deepEqual([draft(), setBy(), prices()], [{ customerId: "c-esi", priceLevelId: BASE }, "hand", [1200]]);
});

test("without the capability: removing the customer goes back to the base; another one keeps an allowed level", async () => {
  const app = await start({ role: "salesperson" });
  await addMilo(app);
  await pick(app, "Ama");
  assert.deepEqual([draft().priceLevelId, prices()], ["w", [1000]]);
  await remove(app);
  assert.deepEqual([draft(), setBy(), prices()], [{}, "default", [1200]]);

  await closeSheet(app);
  await pick(app, "Ama");
  await pick(app, "Esi");
  assert.deepEqual([draft().priceLevelId, questions(app)], ["w", 0], "Esi may buy at Wholesale too");
  await pick(app, "Kofi");
  assert.deepEqual([draft().priceLevelId, questions(app), prices()], [BASE, 0, [1200]], "Kofi may not");
});

test("with the capability: removing keeps the level", async () => {
  const app = await start();
  await addMilo(app);
  await pick(app, "Ama");
  await remove(app);
  assert.deepEqual([draft(), prices()], [{ priceLevelId: "w" }, [1000]]);
});

test("Edit contact: beside Remove, over the sheet; X leaves the sale as it was", async () => {
  const app = await start();
  await addMilo(app);
  await openSheet(app);
  assert.equal(action(app, "data-edit-sale-customer"), undefined, "no customer yet");
  await pick(app, "Ama");
  await openEditor(app);
  assert.ok(sheet(app) && editor(app), "the sheet stays under the form");
  assert.match(app.text(), /Contact details for Ama/);
  await app.phoneBack();
  await settled(app);
  assert.equal(editor(app), undefined);
  assert.ok(sheet(app), "one Back per layer");
  assert.deepEqual([draft().priceLevelId, prices()], ["w", [1000]]);
});

test("Edit contact, a new starting level: the sale takes it when a customer set the level, and says so", async () => {
  const app = await start();
  await addMilo(app);
  await pick(app, "Ama");
  await openEditor(app);
  await tick(app, "data-price-level-start", "d");
  await saveContact(app);
  assert.equal(editor(app), undefined);
  assert.ok(sheet(app));
  assert.deepEqual([draft(), prices()], [{ customerId: "c-ama", priceLevelId: "d" }, [800]]);
  assert.equal(textOf(marked(app, "data-level-said")[0]), "Selling at Distributor prices for Ama.");

  // Chosen again in this sheet, the picker knows the new levels.
  await remove(app);
  await closeSheet(app);
  await pick(app, "Kofi");
  await pick(app, "Ama");
  assert.equal(draft().priceLevelId, "d");
});

test("Edit contact, a new starting level: a level set by hand stays", async () => {
  const app = await start();
  await addMilo(app);
  await pick(app, "Ama");
  await row(app, "Wholesale");
  await openEditor(app);
  await tick(app, "data-price-level-start", "d");
  await saveContact(app);
  assert.deepEqual([draft().priceLevelId, setBy(), prices()], ["w", "hand", [1000]]);
  assert.equal((await m.db.customers.get("c-ama")).priceLevelId, "d");
});

// MONEY ALREADY ENTERED (design section 12, point 14): a split with a typed cash part, left to go back to Sell.
async function enterCash(app) {
  await app.tap(/Split payment$/);
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "SplitPayment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "9.00");
  await app.tap(/^Save$/);
  await settled(app);
}
// Choose, edit, a level row and Remove: none of them moves the level or a price.
async function nothingMoves(app) {
  const stays = () => assert.deepEqual([draft().priceLevelId, prices()], ["w", [1000]]);
  await pick(app, "Kofi");
  assert.equal(questions(app), 0);
  stays();
  await pick(app, "Ama");
  stays();
  await openSheet(app);
  assert.deepEqual(rows(app).map((node) => node.props.disabled), [true, false, true]);
  // The reason is under the greyed rows and describes their group.
  const reason = marked(app, "data-money-received")[0];
  assert.equal(textOf(reason), "Money is already received for this sale. Prices stay the same.");
  assert.match(reason.props.className, /text-helper/);
  assert.equal(marked(app, "data-sale-levels")[0].props["aria-describedby"], reason.props.id);
  await row(app, "Retail");
  stays();
  await openEditor(app);
  await tick(app, "data-price-level-start", "d");
  await saveContact(app);
  stays();
  await remove(app);
  assert.equal(draft().customerId, undefined);
  stays();
}

test("phone: a split left with Back to Sell holds its cash, so nothing on the sheet moves a price", async () => {
  const app = await start();
  await addMilo(app);
  await pick(app, "Ama");
  await app.tap(/^Next · /);
  await enterCash(app);
  await app.tap("Back");
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "SellWithItems", app.text());
  await nothingMoves(app);
});

test("wide: Sell opened from the side menu over a split with cash in it", async () => {
  const app = await start({ width: 1280 });
  await addMilo(app);
  await pick(app, "Ama");
  await enterCash(app);
  await app.tab("Sell");
  await settled(app);
  assert.equal(app.route, "SellWithItems");
  await nothingMoves(app);
});
