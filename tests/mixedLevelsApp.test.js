import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Mixed price levels in one sale on the app (design section 13, point 8): a line's own level is chosen on 38 How
// many?, opened from the cart line. Milo is 12 at Retail, 10 at Wholesale, 8 at Distributor; Sugar 9 and 7, with no
// price of its own at Distributor. Ama may buy at Wholesale and Distributor, Esi at Wholesale, Kofi at Retail only.
const BASE = "level-base";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
  globalThis.__posBrowserBack?.handlers.splice(0);
});

const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const draft = () => globalThis.__posSaleDraft.get().saleCustomer ?? {};
const own = () => Object.values(globalThis.__posSaleDraft.get().saleLineLevels ?? {});
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];
const lines = () => Object.fromEntries(cart().map((line) => [line.name, [line.unitPricePesewas, line.priceLevelId]]));
const choices = (app) => marked(app, "data-line-level");
const named = (node, mark) => textOf([...walk(node)].find((child) => child.props?.[mark] !== undefined));
const shown = (app) => choices(app).map((node) => [named(node, "data-line-level-name"), named(node, "data-line-level-price"), node.props["aria-checked"]]);
const tilePrice = (app, name) => textOf([...walk(nodes(app).find((node) => node.props?.["data-item-tile"] === name))].find((node) => node.props?.["data-tile-price"] !== undefined));
const questions = (app) => nodes(app).filter((node) => node.props?.role === "alertdialog").length;
// The two buttons of the sheet are components: the node that carries the mark is found by it, whatever its type.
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
async function start({ role = "owner", width, levels = [level(BASE, null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2)] } = {}) {
  await m.db.priceLevels.bulkAdd(levels);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  const sugar = await m.products.createProduct({ name: "Sugar", price: "9", cost: "5" });
  const rice = await m.products.createProduct({ name: "Rice", price: "6", cost: "4" });
  await m.db.products.update(rice.id, { unit: "kg" });
  for (const [id, productId, priceLevelId, pricePesewas] of [["m-w", milo.id, "w", 1000], ["m-d", milo.id, "d", 800], ["s-w", sugar.id, "w", 700]]) {
    await m.db.itemPrices.add({ id, productId, priceLevelId, pricePesewas, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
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
async function tapTile(app, name) {
  nodes(app).find((node) => node.props?.["data-item-tile"] === name).props.onClick();
  await settled(app);
}
// The quantity of a cart line: in the sale sheet on the phone, in This sale on wide.
async function openLine(app, name) {
  const label = m.posText("sellItems.quantity", { name });
  const target = () => nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === label);
  if (!target()) {
    action(app, "data-sale-summary").props.onClick();
    await settled(app);
  }
  target().props.onClick();
  await settled(app);
  await settled(app);
  assert.equal(app.route, "HowManyItem", app.text());
}
// Settle only: reading the queries again here would mount 38's choice again and lose what it just said.
async function choose(app, name) {
  choices(app).find((node) => named(node, "data-line-level-name") === name).props.onClick();
  await app.settle();
  await app.settle();
}
async function back(app) {
  await app.phoneBack();
  await settled(app);
}
// The phone's sale sheet closed, so Sell itself is showing.
async function toSell(app) {
  while (app.route !== "SellWithItems" || marked(app, "data-sale-sheet").length) await back(app);
}
async function openSheet(app) {
  if (marked(app, "data-customer-sheet").length) return;
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
}
async function pickInSheet(app, name) {
  await openSheet(app);
  nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel")).props.onChange({ target: { value: name } });
  await app.settle();
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes(name)).props.onClick();
  await settled(app);
}
async function saleLevel(app, name) {
  await openSheet(app);
  marked(app, "data-sale-level").find((node) => textOf(node).trim() === name).props.onClick();
  await settled(app);
  await back(app);
}
async function ownLine(app, name, levelName) {
  await openLine(app, name);
  await choose(app, levelName);
  await toSell(app);
}

test("38 from a cart line: every level with its price; a tap moves the line at once and Back keeps it", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await openLine(app, "Milo");
  assert.deepEqual(shown(app), [["Retail", "₵12.00", true], ["Wholesale", "₵10.00", false], ["Distributor", "₵8.00", false]]);
  assert.match(app.text(), /Price level/);
  assert.equal(marked(app, "data-money-received").length, 0);

  await choose(app, "Distributor");
  assert.equal(app.route, "HowManyItem");
  assert.match(app.text(), /₵8\.00 each/);
  assert.deepEqual(shown(app).map(([, , on]) => on), [false, false, true]);
  assert.equal(textOf(marked(app, "data-line-level-said")[0]), "Selling at Distributor");
  assert.match(app.text(), /Add 1/, "the quantity being typed is left alone");

  await toSell(app);
  assert.deepEqual(lines(), { Milo: [800, "d"], Sugar: [900, BASE] });
  assert.deepEqual([tilePrice(app, "Milo"), tilePrice(app, "Sugar")], ["₵8.00", "₵9.00"]);

  // One line per item: the tile adds at the line's level. A change of the sale's level moves only the line that follows.
  await tapTile(app, "Milo");
  assert.deepEqual(cart().map((line) => [line.name, line.quantityMilli, line.total_amount]), [["Milo", 2000, 1600], ["Sugar", 1000, 900]]);
  await saleLevel(app, "Wholesale");
  assert.deepEqual(lines(), { Milo: [800, "d"], Sugar: [700, "w"] });
  assert.deepEqual([tilePrice(app, "Milo"), tilePrice(app, "Sugar")], ["₵8.00", "₵7.00"]);

  // The sale's own level chosen for the line: it follows again.
  await ownLine(app, "Milo", "Wholesale");
  assert.deepEqual(own(), []);
  await saleLevel(app, "Retail");
  assert.deepEqual(lines(), { Milo: [1200, BASE], Sugar: [900, BASE] });
});

test("Add on 38 keeps the line's level, and an item without a price there is sold at the base price", async () => {
  const app = await start();
  await tapTile(app, "Sugar");
  await openLine(app, "Sugar");
  assert.deepEqual(shown(app).map(([, price]) => price), ["₵9.00", "₵7.00", "₵9.00"]);
  await choose(app, "Distributor");
  await app.tap(/^Add 1/);
  await settled(app);
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(cart().map((line) => [line.priceLevelId, line.priceSource, line.total_amount]), [["d", "fallback", 900]]);
});

test("a line taken out and added again follows the sale", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await ownLine(app, "Milo", "Distributor");
  action(app, "data-sale-summary").props.onClick();
  await settled(app);
  nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === "Remove Milo").props.onClick();
  await settled(app);
  assert.deepEqual(own(), []);
  await toSell(app);
  assert.equal(tilePrice(app, "Milo"), "₵12.00");
  await tapTile(app, "Milo");
  assert.deepEqual(lines(), { Milo: [1200, BASE] });
});

test("38 opened for a new line has no level choice; a shop with one level has none either", async () => {
  const app = await start();
  await tapTile(app, "Rice");
  await settled(app);
  assert.equal(app.route, "HowManyItem");
  assert.equal(choices(app).length, 0);
  assert.doesNotMatch(app.text(), /Price level/);
});

test("a shop with one level: no choice on a cart line", async () => {
  const app = await start({ levels: [level(BASE, null, 0, true)] });
  await tapTile(app, "Milo");
  await openLine(app, "Milo");
  assert.equal(choices(app).length, 0);
});

test("without change_sale_price_level: no choice without a customer, else the base and theirs; outside levels go back without a question", async () => {
  const app = await start({ role: "salesperson" });
  await tapTile(app, "Milo");
  await openLine(app, "Milo");
  assert.equal(choices(app).length, 0, "no customer: one level only");
  await toSell(app);

  await pickInSheet(app, "Ama");
  await openLine(app, "Milo");
  assert.deepEqual(shown(app).map(([name]) => name), ["Retail", "Wholesale", "Distributor"]);
  await choose(app, "Distributor");
  await toSell(app);

  // Esi may buy at Wholesale, not at Distributor.
  await pickInSheet(app, "Esi");
  assert.equal(questions(app), 0);
  assert.deepEqual([own(), lines().Milo], [[], [1000, "w"]]);
  await openLine(app, "Milo");
  assert.deepEqual(shown(app).map(([name]) => name), ["Retail", "Wholesale"]);
  await choose(app, "Retail");
  await toSell(app);
  assert.deepEqual(lines().Milo, [1200, BASE]);

  // Removing the customer: the sale and every line back to the base.
  await openSheet(app);
  action(app, "data-remove-customer").props.onClick();
  await settled(app);
  assert.deepEqual([draft(), own(), lines().Milo], [{}, [], [1200, BASE]]);
});

const answer = async (app, words) => { await app.tap(words); await settled(app); };
const asked = (app, name, keep) => {
  assert.equal(questions(app), 1, app.text());
  assert.match(app.text(), new RegExp(`Use ${name}’s `));
  const dialog = nodes(app).find((node) => node.props?.role === "alertdialog");
  assert.equal(textOf([...walk(dialog)].filter((node) => node.type === "button").at(-1)).trim(), keep);
};

test("Sell sheet, with the capability: an own level the customer may buy at stays without a question", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await ownLine(app, "Milo", "Distributor");
  await pickInSheet(app, "Ama");
  assert.equal(questions(app), 0);
  assert.deepEqual([draft().priceLevelId, own(), lines()], ["w", ["d"], { Milo: [800, "d"], Sugar: [700, "w"] }]);
});

test("Sell sheet: only a line is outside the customer's levels: asked, Keep changes nothing, Use makes the line follow", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await ownLine(app, "Milo", "Distributor");

  await pickInSheet(app, "Kofi");
  asked(app, "Kofi", "Keep Distributor prices");
  assert.equal(textOf(marked(app, "data-sale-said")[0]), "Selling at Retail prices for Kofi.");
  await answer(app, "Keep Distributor prices");
  assert.deepEqual([draft().customerId, own(), lines().Milo], ["c-kofi", ["d"], [800, "d"]]);

  // The sale moves to Esi's start at once, as before; the line is asked about.
  await pickInSheet(app, "Esi");
  asked(app, "Esi", "Keep Distributor prices");
  assert.equal(draft().priceLevelId, "w");
  await answer(app, "Use Wholesale prices");
  assert.deepEqual([own(), lines().Milo], [[], [1000, "w"]]);
});

test("Sell sheet: the level set by hand and a line outside: one question; Use moves both", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await saleLevel(app, "Wholesale");
  await ownLine(app, "Milo", "Distributor");
  await pickInSheet(app, "Kofi");
  asked(app, "Kofi", "Keep Wholesale prices");
  await answer(app, "Use Retail prices");
  assert.deepEqual([draft().priceLevelId, own(), lines()], [BASE, [], { Milo: [1200, BASE], Sugar: [900, BASE] }]);
});

test("Sell sheet: the sale stays at an allowed level that is not their start: Use gives the outside line their start", async () => {
  const app = await start();
  await person("c-yaw", "Yaw", BASE, { allowedPriceLevelIds: ["d"] });
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await saleLevel(app, "Distributor");
  await ownLine(app, "Sugar", "Wholesale");
  await pickInSheet(app, "Yaw");
  asked(app, "Yaw", "Keep Wholesale prices");
  await answer(app, "Use Retail prices");
  assert.deepEqual([draft().priceLevelId, lines()], ["d", { Milo: [800, "d"], Sugar: [900, BASE] }]);
});

async function toOwe(app) {
  await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
}
async function pickOn17(app, name) {
  nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel")).props.onChange({ target: { value: name } });
  await app.settle();
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && textOf(node).includes(name)).props.onClick();
  await settled(app);
}
const owed = (app) => textOf(marked(app, "data-owed-tile")[0]);

for (const [words, total, levels] of [["Use Retail prices", "Owed₵12.00", [1200, BASE]], ["Keep Distributor prices", "Owed₵8.00", [800, "d"]]]) {
  test(`17, only a line outside the person's levels: ${words}`, async () => {
    const app = await start();
    await tapTile(app, "Milo");
    await ownLine(app, "Milo", "Distributor");
    await toOwe(app);
    await pickOn17(app, "Kofi");
    asked(app, "Kofi", "Keep Distributor prices");
    await answer(app, words);
    assert.equal(owed(app), total);
    assert.deepEqual(lines().Milo, levels);
  });
}

test("17 without the capability: a line outside the person's levels follows the sale without a question", async () => {
  const app = await start({ role: "salesperson" });
  await tapTile(app, "Milo");
  await pickInSheet(app, "Ama");
  await ownLine(app, "Milo", "Distributor");
  await toOwe(app);
  await pickOn17(app, "Esi");
  assert.equal(questions(app), 0);
  assert.deepEqual([own(), lines().Milo, owed(app)], [[], [1000, "w"], "Owed₵10.00"]);
});

test("money received: the choices are off with the reason, and another customer changes no line", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await ownLine(app, "Milo", "Distributor");
  await app.tap(/^Next · /);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  await settled(app);
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "9.00");
  await app.tap(/^Save$/);
  await settled(app);
  await app.tap("Back");
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "SellWithItems", app.text());

  await openLine(app, "Milo");
  assert.deepEqual(choices(app).map((node) => node.props.disabled), [true, true, false]);
  const reason = marked(app, "data-money-received")[0];
  assert.equal(textOf(reason), "Money is already received for this sale. Prices stay the same.");
  assert.equal(marked(app, "data-line-levels")[0] && nodes(app).find((node) => node.props?.role === "radiogroup").props["aria-describedby"], reason.props.id);
  await choose(app, "Retail");
  assert.deepEqual(lines().Milo, [800, "d"]);
  await toSell(app);
  await pickInSheet(app, "Kofi");
  assert.equal(questions(app), 0);
  assert.deepEqual([own(), lines()], [["d"], { Milo: [800, "d"], Sugar: [900, BASE] }]);
});

// The level tags of the lines, by their item: the tag's words, and whether it is a button.
const tags = (app) => nodes(app).filter((node) => node.props?.["data-line-tag"] !== undefined)
  .map((node) => [textOf(node).trim(), node.type, node.props["aria-label"] ?? ""]);
async function openSale(app) {
  action(app, "data-sale-summary").props.onClick();
  await settled(app);
}

test("phone: only a line at another level carries its tag; the tag opens 38 as the quantity does; 55 lists it", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await openSale(app);
  assert.deepEqual(tags(app), [], "an ordinary sale has no tag");
  await toSell(app);
  await ownLine(app, "Milo", "Distributor");
  await openSale(app);
  assert.deepEqual(tags(app), [["Distributor", "button", "Milo, Selling at Distributor"]]);
  assert.match(textOf(marked(app, "data-customer-tile")[0]), /Retail/, "the tile keeps the sale's level");
  nodes(app).find((node) => node.props?.["data-line-tag"] !== undefined).props.onClick();
  await settled(app);
  await settled(app);
  assert.equal(app.route, "HowManyItem");
  await toSell(app);

  // The sale moved to the line's level: no tag on it, and the line that followed has none either.
  await saleLevel(app, "Distributor");
  await openSale(app);
  assert.deepEqual(tags(app), []);
  await toSell(app);
  await saleLevel(app, "Retail");
  await app.tap(/^Next · /);
  await settled(app);
  assert.equal(app.route, "ReviewAndPay");
  assert.deepEqual(tags(app), [["Distributor", "span", ""]]);
});

test("without a choice the tag is words only", async () => {
  const app = await start({ role: "salesperson" });
  await tapTile(app, "Milo");
  await pickInSheet(app, "Ama");
  await ownLine(app, "Milo", "Distributor");
  await openSale(app);
  assert.deepEqual(tags(app), [["Distributor", "button", "Milo, Selling at Distributor"]]);
  await toSell(app);
  // Removing the customer sends every line back to the base: no tag.
  await openSheet(app);
  action(app, "data-remove-customer").props.onClick();
  await settled(app);
  await back(app);
  await openSale(app);
  assert.deepEqual(tags(app), []);
});

test("wide: This sale shows the tag under the name and it opens the dialog", async () => {
  const app = await start({ width: 1280 });
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await openLine(app, "Sugar");
  await choose(app, "Wholesale");
  await back(app);
  assert.deepEqual(tags(app), [["Wholesale", "button", "Sugar, Selling at Wholesale"]]);
  nodes(app).find((node) => node.props?.["data-line-tag"] !== undefined).props.onClick();
  await settled(app);
  assert.equal(app.route, "HowManyItem");
  assert.equal(marked(app, "data-wide-dialog").length, 1);
});

test("wide: the quantity in This sale opens the dialog with the choice, and the pane follows", async () => {
  const app = await start({ width: 1280 });
  await tapTile(app, "Milo");
  await openLine(app, "Milo");
  assert.equal(marked(app, "data-wide-dialog").length, 1);
  await choose(app, "Distributor");
  assert.equal(marked(app, "data-wide-dialog").length, 1, "the dialog stays");
  await back(app);
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(lines().Milo, [800, "d"]);
  assert.equal(textOf(nodes(app).find((node) => node.props?.["data-sale-total"] !== undefined)), "Total₵8.00");
});
