import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Mixed price levels in one sale on the app (design section 13, point 8): a line's level is chosen on the line itself,
// through the tag under its name. Milo is 12 at Retail, 10 at Wholesale, 8 at Distributor; Sugar 9 and 7, with no price
// of its own at Distributor. Ama may buy at Wholesale and Distributor, Esi at Wholesale, Kofi at Retail only.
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
const lines = () => Object.fromEntries(cart().filter((line) => line.productId).map((line) => [line.name, [line.unitPricePesewas, line.priceLevelId]]));
const choices = (app) => marked(app, "data-line-level");
const named = (node, mark) => textOf([...walk(node)].find((child) => child.props?.[mark] !== undefined));
const shown = (app) => choices(app).map((node) => [named(node, "data-line-level-name"), named(node, "data-line-level-price"), node.props["aria-checked"]]);
const tilePrice = (app, name) => textOf([...walk(nodes(app).find((node) => node.props?.["data-item-tile"] === name))].find((node) => node.props?.["data-tile-price"] !== undefined));
const questions = (app) => nodes(app).filter((node) => node.props?.role === "alertdialog").length;
const said = (app) => textOf(marked(app, "data-line-level-said")[0]);
// The two buttons of the sheet are components: the node that carries the mark is found by it, whatever its type.
const action = (app, mark) => [...walk(app.view.tree)].find((node) => node.props?.[mark] !== undefined && typeof node.props.onClick === "function");
// The level tags of the lines: [words, element, accessible name].
const tagNodes = (app) => marked(app, "data-line-tag");
const tags = (app) => tagNodes(app).map((node) => [textOf(node).trim(), node.type, node.props["aria-label"] ?? ""]);
const tagOf = (app, name) => tagNodes(app).find((node) => node.props["aria-label"]?.startsWith(`${name}, `));
const look = (app) => tagNodes(app).map((node) => [textOf(node).trim(), node.props["data-own"], node.props["aria-expanded"]]);
const chevrons = (app) => marked(app, "data-line-tag-chevron").length + [...walk(app.view.tree)].filter((node) => node.props?.["data-line-tag-chevron"] !== undefined && typeof node.type !== "string").length;

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
// Settle only: reading the queries again would mount the lines again and fold what is unfolded.
async function quiet(app) {
  await app.settle();
  await app.settle();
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
// The sale's lines on show: the sale sheet on the phone, This sale on wide (no summary button there).
async function openSale(app) {
  const summary = action(app, "data-sale-summary");
  if (summary && !marked(app, "data-sale-sheet").length) {
    summary.props.onClick();
    await settled(app);
  }
}
async function openLine(app, name) {
  await openSale(app);
  tagOf(app, name).props.onClick();
  await quiet(app);
  assert.ok(choices(app).length > 1, app.text());
}
async function choose(app, name) {
  choices(app).find((node) => named(node, "data-line-level-name") === name).props.onClick();
  await quiet(app);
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

test("every line carries its level; a tap unfolds the levels inside it, and a choice applies at once and folds it", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await openSale(app);
  assert.deepEqual(tags(app), [["Retail", "button", "Milo, Price level, Retail"], ["Retail", "button", "Sugar, Price level, Retail"]]);
  assert.deepEqual(look(app), [["Retail", "false", false], ["Retail", "false", false]]);
  assert.equal(chevrons(app) > 0, true);
  assert.equal(choices(app).length, 0, "folded");

  await openLine(app, "Milo");
  assert.deepEqual(shown(app), [["Retail", "₵12.00", true], ["Wholesale", "₵10.00", false], ["Distributor", "₵8.00", false]]);
  assert.equal([...walk(marked(app, "data-line-levels")[0])].find((node) => node.props?.role === "radiogroup").props["aria-label"], "Price level");
  assert.deepEqual(look(app).map(([, , open]) => open), [true, false]);

  await choose(app, "Distributor");
  assert.equal(choices(app).length, 0, "the line folds");
  assert.equal(said(app), "Selling at Distributor");
  assert.deepEqual(look(app), [["Distributor", "true", false], ["Retail", "false", false]]);
  assert.deepEqual(lines(), { Milo: [800, "d"], Sugar: [900, BASE] });
  assert.match(app.text(), /₵8\.00/);
  assert.equal(app.route, "SellWithItems");

  // One line per item: the tile adds at the line's level. A change of the sale's level moves only the line that follows.
  await toSell(app);
  assert.deepEqual([tilePrice(app, "Milo"), tilePrice(app, "Sugar")], ["₵8.00", "₵9.00"]);
  await tapTile(app, "Milo");
  assert.deepEqual(cart().map((line) => [line.name, line.quantityMilli, line.total_amount]), [["Milo", 2000, 1600], ["Sugar", 1000, 900]]);
  await saleLevel(app, "Wholesale");
  assert.deepEqual(lines(), { Milo: [800, "d"], Sugar: [700, "w"] });
  assert.match(textOf(marked(app, "data-customer-tile")[0]), /Wholesale/, "the tile keeps the sale's level");

  // The sale's own level chosen for the line: it follows again.
  await ownLine(app, "Milo", "Wholesale");
  assert.deepEqual(own(), []);
  await saleLevel(app, "Retail");
  assert.deepEqual(lines(), { Milo: [1200, BASE], Sugar: [900, BASE] });
});

test("one line unfolded at a time; a second tap folds it; the phone's back key closes the sale sheet", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await openLine(app, "Milo");
  await openLine(app, "Sugar");
  assert.equal(marked(app, "data-line-levels").length, 1);
  assert.deepEqual(look(app).map(([, , open]) => open), [false, true]);
  assert.deepEqual(shown(app).map(([, price]) => price), ["₵9.00", "₵7.00", "₵9.00"], "no price of its own there: the base price");

  tagOf(app, "Sugar").props.onClick();
  await quiet(app);
  assert.equal(choices(app).length, 0);

  await openLine(app, "Sugar");
  await back(app);
  assert.equal(app.route, "SellWithItems");
  assert.equal(marked(app, "data-sale-sheet").length, 0, "one Back: no history entry of its own");
  assert.deepEqual(lines(), { Milo: [1200, BASE], Sugar: [900, BASE] });
});

test("tapping the ticked choice changes nothing: a line's, and the sale's on the Customer sheet", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await ownLine(app, "Milo", "Distributor");
  // The sale then moves to the line's own level: the line keeps it as its own, and a tap on it must not undo that.
  await saleLevel(app, "Distributor");
  await openLine(app, "Milo");
  await choose(app, "Distributor");
  assert.deepEqual([own(), lines().Milo], [["d"], [800, "d"]]);
  assert.equal(choices(app).length, 3, "the line stays unfolded");
  assert.equal(said(app), "");
  await toSell(app);

  globalThis.__posSaleDraft.reset();
  await tapTile(app, "Sugar");
  await openSheet(app);
  const origin = () => globalThis.__posSaleDraft.get().saleLevelOrigin?.by;
  marked(app, "data-sale-level").find((node) => node.props["aria-pressed"]).props.onClick();
  await quiet(app);
  assert.equal(origin(), undefined, "the level is not marked as set by hand");
  assert.equal(textOf(marked(app, "data-level-said")[0]), "");
});

test("an item with no price at the chosen level is sold there at the base price", async () => {
  const app = await start();
  await tapTile(app, "Sugar");
  await ownLine(app, "Sugar", "Distributor");
  assert.deepEqual(cart().map((line) => [line.priceLevelId, line.priceSource, line.total_amount]), [["d", "fallback", 900]]);
});

test("a line taken out and added again follows the sale", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await ownLine(app, "Milo", "Distributor");
  await openSale(app);
  nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === "Remove Milo").props.onClick();
  await settled(app);
  assert.deepEqual(own(), []);
  await toSell(app);
  assert.equal(tilePrice(app, "Milo"), "₵12.00");
  await tapTile(app, "Milo");
  assert.deepEqual(lines(), { Milo: [1200, BASE] });
});

test("How many? has no level part: on a new line, and on a line with its own level, whose price it shows", async () => {
  const app = await start();
  await tapTile(app, "Rice");
  await settled(app);
  assert.equal(app.route, "HowManyItem");
  assert.doesNotMatch(app.text(), /Price level/);
  await toSell(app);

  await tapTile(app, "Milo");
  await ownLine(app, "Milo", "Distributor");
  await openSale(app);
  nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === m.posText("sellItems.quantity", { name: "Milo" })).props.onClick();
  await settled(app);
  assert.equal(app.route, "HowManyItem");
  assert.doesNotMatch(app.text(), /Price level/);
  assert.equal(choices(app).length, 0);
  assert.match(app.text(), /₵8\.00 each/);
  await app.tap(/^Add 1/);
  await settled(app);
  assert.deepEqual(lines().Milo, [800, "d"]);
});

test("a shop with one level has no tag", async () => {
  const app = await start({ levels: [level(BASE, null, 0, true)] });
  await tapTile(app, "Milo");
  await openSale(app);
  assert.equal(tagNodes(app).length, 0);
  assert.equal(marked(app, "data-line-level-said").length, 0);
});

test("the Other amount line has no tag", async () => {
  const app = await start();
  await app.tap("Sell by amount");
  await settled(app);
  for (const key of ["5"]) await app.tap(key);
  await app.tap("Sell with items");
  await settled(app);
  await tapTile(app, "Milo");
  await openSale(app);
  assert.ok(nodes(app).some((node) => node.props?.["aria-label"] === "Remove Other amount"), app.text());
  assert.deepEqual(tags(app).map(([, , name]) => name), ["Milo, Price level, Retail"]);
});

test("without change_sale_price_level: no tag without a customer, else the base and theirs; outside levels go back without a question", async () => {
  const app = await start({ role: "salesperson" });
  await tapTile(app, "Milo");
  await openSale(app);
  assert.deepEqual(tags(app), [], "no customer: one level only, and no line differs");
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

const MONEY = "Money is already received for this sale. Prices stay the same.";
async function takeMoney(app) {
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
}

test("money received: the tags stay, greyed and shut, the reason stands once above the lines, and no line changes", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await ownLine(app, "Milo", "Distributor");
  await takeMoney(app);

  await openSale(app);
  assert.deepEqual(tagNodes(app).map((node) => [textOf(node).trim(), node.props.disabled]), [["Distributor", true], ["Retail", true]]);
  assert.equal(chevrons(app), 0);
  const reasons = marked(app, "data-money-received");
  assert.deepEqual(reasons.map(textOf), [MONEY]);
  for (const tag of tagNodes(app)) assert.equal(tag.props["aria-describedby"], reasons[0].props.id);
  tagOf(app, "Milo").props.onClick();
  await quiet(app);
  assert.equal(choices(app).length, 0, "it does not unfold");

  await toSell(app);
  await pickInSheet(app, "Kofi");
  assert.equal(questions(app), 0);
  assert.deepEqual([own(), lines()], [["d"], { Milo: [800, "d"], Sugar: [900, BASE] }]);
});

test("without a choice only a line that differs shows its level, as words", async () => {
  const app = await start({ role: "salesperson" });
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await pickInSheet(app, "Ama");
  await ownLine(app, "Milo", "Distributor");
  await takeMoney(app);
  // Kofi buys at Retail only, and with money received no line moves.
  await pickInSheet(app, "Kofi");
  await openSale(app);
  assert.deepEqual(tags(app), [["Distributor", "span", ""]]);
  assert.deepEqual(marked(app, "data-money-received").map(textOf), [MONEY]);
});

test("55 lists a line that differs with its plain tag, not a button", async () => {
  const app = await start();
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  await ownLine(app, "Milo", "Distributor");
  await app.tap(/^Next · /);
  await settled(app);
  assert.equal(app.route, "ReviewAndPay");
  assert.deepEqual(tags(app), [["Distributor", "span", ""]]);
});

test("wide: This sale has the tags and unfolds inside the line; no dialog, and the total follows", async () => {
  const app = await start({ width: 1280 });
  await tapTile(app, "Milo");
  await tapTile(app, "Sugar");
  assert.deepEqual(tags(app).map(([words]) => words), ["Retail", "Retail"]);
  await openLine(app, "Sugar");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  await choose(app, "Wholesale");
  assert.equal(choices(app).length, 0);
  assert.equal(said(app), "Selling at Wholesale");
  assert.deepEqual(look(app), [["Retail", "false", false], ["Wholesale", "true", false]]);
  assert.equal(textOf(nodes(app).find((node) => node.props?.["data-sale-total"] !== undefined)), "Total₵19.00");
  assert.equal(app.route, "SellWithItems");
});
