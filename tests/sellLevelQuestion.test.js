import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on Sell, part 2: the question of Who owes you? when the person picked may not buy at the sale's level
// (design section 13, points 6 and 7). The base level is always allowed, so the question needs a sale at another one.
const BASE = "level-base";
const QUESTION = "Use Kofi’s Retail prices?";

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
// Milo 12, at Wholesale 10; Ama may buy at Wholesale, Kofi and Esi only at Retail.
async function start({ levels = [level(BASE, null, 0, true), level("w", "Wholesale", 1)], width, role = "owner" } = {}) {
  await m.db.priceLevels.bulkAdd(levels);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  await m.db.itemPrices.add({ id: "p-w", productId: milo.id, priceLevelId: "w", pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await person("c-ama", "Ama", "w");
  await person("c-kofi", "Kofi");
  await person("c-esi", "Esi");
  await person("c-abena", "Abena", "w");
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
// The sale at Wholesale, chosen by hand on the Sell sheet, which is then closed.
async function toWholesale(app) {
  await byHand(app, 1);
  await app.phoneBack();
  await settled(app);
}
async function toOwe(app, { wholesale = false } = {}) {
  await addMilo(app);
  if (wholesale) await toWholesale(app);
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
const noDialog = (app) => assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 0);

test("a level the person may not buy at: the question, and Use prices the sale again and 17 shows the new amount", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  assert.equal(owed(app), "Owed₵10.00");
  await pick(app, "Kofi");
  assert.ok(asking(app), app.text());
  assert.deepEqual(buttons(app).slice(-2), ["Use Retail prices", "Keep Wholesale prices"]);
  assert.equal(buttons(app).filter((words) => words === "Cancel").length, 0);
  assert.equal(nodes(app).filter((node) => node.props?.role === "alertdialog").length, 1);
  assert.deepEqual(draft(), { priceLevelId: "w" }, "nothing changes before the answer");

  await answer(app, "Use Retail prices");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: BASE });
  assert.equal(owed(app), "Owed₵12.00");
  assert.deepEqual(cart().map((line) => [line.unitPricePesewas, line.priceLevelId]), [[1200, BASE]]);

  await app.tap("Next");
  await app.tap(/^Save/);
  await settled(app);
  const [debt] = await m.db.debts.toArray();
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([debt.customerId, debt.amountPesewas, sale.priceLevelId], ["c-kofi", 1200, BASE]);
});

// PL-10 item 0: a level nobody set by hand is asked about when the person starts at another one, for every person.
const AMA = "Use Ama’s Wholesale prices?";
for (const role of ["owner", "salesperson"]) {
  test(`${role}: a retail sale nobody set by hand, a wholesale buyer picked: asked; Keep stays, and picking them again asks nothing`, async () => {
    const app = await start({ role });
    await toOwe(app);
    await pick(app, "Ama");
    assert.ok(app.text().includes(AMA), app.text());
    assert.deepEqual(buttons(app).slice(-2), ["Use Wholesale prices", "Keep Retail prices"]);
    await answer(app, "Keep Retail prices");
    assert.deepEqual(draft(), { customerId: "c-ama" });
    assert.equal(owed(app), "Owed₵12.00");
    await pick(app, "Ama");
    noDialog(app);
    assert.equal(owed(app), "Owed₵12.00");
  });

  test(`${role}: the same question answered Use takes the person's starting level`, async () => {
    const app = await start({ role });
    await toOwe(app);
    await pick(app, "Ama");
    await answer(app, "Use Wholesale prices");
    assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" });
    assert.equal(owed(app), "Owed₵10.00");
  });
}

test("a level set by hand and allowed for the person stays without a question", async () => {
  const app = await start();
  await addMilo(app);
  await byHand(app, 0);
  await app.phoneBack();
  await settled(app);
  await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await pick(app, "Ama");
  noDialog(app);
  assert.equal(owed(app), "Owed₵12.00");
});

test("New person starting at Wholesale on a retail sale: asked on 34, Keep saves at Retail", async () => {
  const app = await start();
  await toOwe(app);
  await newPerson(app, "yaw", "w");
  await submit(app);
  assert.match(app.text(), /Use Yaw’s Wholesale prices\?/);
  await answer(app, "Keep Retail prices");
  assert.equal(app.route, "WhenWillTheyPay");
  assert.equal(app.params.amountPesewas, 1200);
});

test("money received: a level nobody set by hand is not asked about", async () => {
  const app = await start();
  await toSplit(app);
  await typeCash(app, "9.00");
  await oweTheRest(app);
  await pick(app, "Ama");
  noDialog(app);
  assert.deepEqual(lines(), [[1200, 1200]]);
});

test("without change_sale_price_level: the person's starting level, and no question", async () => {
  const app = await start({ role: "salesperson" });
  await addMilo(app);
  await openSheet(app);
  await pick(app, "Ama");
  assert.deepEqual(draft(), { customerId: "c-ama", priceLevelId: "w" });
  if (app.button(/^Next · /)) await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  assert.equal(owed(app), "Owed₵10.00");
  await pick(app, "Kofi");
  noDialog(app);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: BASE });
  assert.equal(owed(app), "Owed₵12.00");
});

test("Keep sets the customer and leaves the level and the prices", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await pick(app, "Kofi");
  await answer(app, "Keep Wholesale prices");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(owed(app), "Owed₵10.00");
  assert.equal(cart()[0].unitPricePesewas, 1000);
  await pick(app, "Kofi");
  assert.equal(asking(app), false, "already the sale's customer");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" }, "picking them again does not bring their level back");
  assert.equal(owed(app), "Owed₵10.00");
});

test("the phone's back answers Keep and stays on 17", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await pick(app, "Kofi");
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
  assert.equal(asking(app), false);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(owed(app), "Owed₵10.00");
});

test("the same level asks nothing: with no customer the pick stays off the draft, with one it becomes the customer", async () => {
  const app = await start();
  await toOwe(app);
  await pick(app, "Kofi");
  noDialog(app);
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
  noDialog(app);
  assert.deepEqual(draft(), { customerId: "c-esi", priceLevelId: BASE });
});

test("a shop with one level asks nothing", async () => {
  const app = await start({ levels: [level(BASE, null, 0, true)] });
  await toOwe(app);
  await pick(app, "Ama");
  noDialog(app);
  assert.deepEqual(draft(), {});
});

// Money already received: 16 Split payment from 55.
async function toSplit(app, { wholesale = false } = {}) {
  await addMilo(app);
  if (wholesale) await toWholesale(app);
  await app.tap(/^Next · /);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "SplitPayment");
}
async function typeCash(app, amount) {
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", amount);
  await app.tap(/^Save$/);
}
async function oweTheRest(app) {
  await app.tap(/^Owe$/);
  await settled(app);
  assert.equal(app.route, "WhoOwesYou");
}
const lines = () => cart().map((line) => [line.unitPricePesewas, line.total_amount]);

test("money received in a split: no question, the person is taken, the level, lines and total stay", async () => {
  const app = await start();
  await toSplit(app, { wholesale: true });
  await typeCash(app, "9.00");
  await oweTheRest(app);
  assert.equal(owed(app), "Owed₵1.00");
  await pick(app, "Kofi");
  noDialog(app);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(owed(app), "Owed₵1.00");
  assert.deepEqual(lines(), [[1000, 1000]]);
  await pick(app, "Kofi");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.deepEqual(lines(), [[1000, 1000]], "picked again: still no new prices");

  await app.tap("Next");
  await app.tap(/^Save/);
  await settled(app);
  // A split's Owe part comes back to 16, and Done saves it all.
  await app.tap(/^Done$/);
  await settled(app);
  const [debt] = await m.db.debts.toArray();
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([debt.customerId, debt.amountPesewas, sale.amountPesewas, sale.priceLevelId], ["c-kofi", 100, 1000, "w"]);
});

test("a split left with Back holds its cash: Owe then asks nothing", async () => {
  const app = await start();
  await toSplit(app, { wholesale: true });
  await typeCash(app, "9.00");
  await app.tap("Back");
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await pick(app, "Kofi");
  noDialog(app);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.deepEqual(lines(), [[1000, 1000]]);
});

test("no money received: a split only filled in by the screen, or with all of it owed, asks as before", async () => {
  const app = await start();
  await toSplit(app, { wholesale: true });
  await app.tap("Back");
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await pick(app, "Kofi");
  assert.ok(asking(app), app.text());
  await answer(app, "Use Retail prices");
  assert.equal(owed(app), "Owed₵12.00");
});

// 34 New person, from 17.
async function newPerson(app, name, levelId) {
  await app.tap(/New person$/);
  assert.equal(app.route, "NewPerson");
  nodes(app).find((node) => node.props?.["data-person-name"] !== undefined).props.onChange({ target: { value: name } });
  await settled(app);
  if (levelId) {
    [...walk(app.view.tree)].find((node) => node.props?.["data-price-level-choice"] === levelId).props.onClick();
    await settled(app);
  }
}
async function submit(app) {
  nodes(app).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settled(app);
}
async function save(app) {
  await app.tap(/^Save/);
  await settled(app);
  const [debt] = await m.db.debts.toArray();
  const [sale] = await m.db.transactions.toArray();
  const person = await m.db.customers.get(debt.customerId);
  return [person.name, person.priceLevelId === "w" ? "w" : "base", debt.amountPesewas, sale.priceLevelId];
}

test("New person who may not buy at the sale's level: the same question, and Use prices the sale again before 18 saves it", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await newPerson(app, "yaw");
  await submit(app);
  assert.equal(app.route, "NewPerson");
  assert.match(app.text(), /Use Yaw’s Retail prices\?/);
  assert.deepEqual(buttons(app).slice(-2), ["Use Retail prices", "Keep Wholesale prices"]);
  await answer(app, "Use Retail prices");
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(draft(), { priceLevelId: BASE });
  assert.deepEqual(lines(), [[1200, 1200]]);
  assert.equal(app.params.amountPesewas, 1200);
  assert.deepEqual(await save(app), ["Yaw", "base", 1200, BASE]);
});

test("New person, Keep: the prices stay, and Back from 18 does not ask a second time", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await newPerson(app, "yaw");
  await submit(app);
  await answer(app, "Keep Wholesale prices");
  assert.equal(app.route, "WhenWillTheyPay");
  assert.equal(app.params.amountPesewas, 1000);
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "NewPerson");
  await submit(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(await save(app), ["Yaw", "base", 1000, "w"]);
});

test("New person who may buy at the sale's level: no question; the sale's customer before them is dropped from the draft", async () => {
  const app = await start();
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  await pick(app, "Ama");
  await toOwe(app);
  await newPerson(app, "yaw", "w");
  await submit(app);
  noDialog(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(draft(), { priceLevelId: "w" });
  assert.equal(app.params.amountPesewas, 1000);
});

test("Use this person on 34: asked for one who may not buy at the level, not for the sale's own customer", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await newPerson(app, "Kofi");
  await app.tap("Use this person");
  await settled(app);
  assert.ok(asking(app), app.text());
  await answer(app, "Keep Wholesale prices");
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });

  await app.phoneBack();
  await settled(app);
  await app.tap("Use this person");
  await settled(app);
  noDialog(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(app.params.amountPesewas, 1000);
});

test("without change_sale_price_level: a new person on 34 sells at the base, and no question", async () => {
  const app = await start({ role: "salesperson" });
  await addMilo(app);
  await openSheet(app);
  await pick(app, "Ama");
  if (app.button(/^Next · /)) await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  assert.equal(owed(app), "Owed₵10.00");
  await newPerson(app, "yaw");
  await submit(app);
  noDialog(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(draft(), { priceLevelId: BASE });
  assert.equal(app.params.amountPesewas, 1200);
});

test("New person after money was received: no question, and the prices stay", async () => {
  const app = await start();
  await toSplit(app, { wholesale: true });
  await typeCash(app, "9.00");
  await oweTheRest(app);
  await newPerson(app, "yaw");
  await submit(app);
  noDialog(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(lines(), [[1000, 1000]]);
});

test("the phone's back on 34's question is Keep", async () => {
  const app = await start();
  await toOwe(app, { wholesale: true });
  await newPerson(app, "yaw");
  await submit(app);
  await app.phoneBack();
  await settled(app);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.deepEqual(lines(), [[1000, 1000]]);
});

test("wide: 34 asks in the wide dialog too", async () => {
  const app = await start({ width: 1024 });
  await addMilo(app);
  await toWholesale(app);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await newPerson(app, "yaw");
  await submit(app);
  assert.equal(marked(app, "data-wide-dialog").length, 1);
  await answer(app, "Use Retail prices");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  assert.equal(app.route, "WhenWillTheyPay");
  assert.equal(app.params.amountPesewas, 1200);
});

// F2 and section 13: on the Sell tile's sheet the question is asked only when the level was set by hand and the person
// may not buy at it.
const setBy = () => globalThis.__posSaleDraft.get().saleLevelOrigin?.by ?? "default";
const tileWords = (app) => marked(app, "data-customer-tile")[0].props["aria-label"];
const sheets = (app) => marked(app, "data-customer-sheet").length;
const said = (app) => textOf(marked(app, "data-sale-said")[0]);
const questions = (app) => nodes(app).filter((node) => node.props?.role === "alertdialog").length;
const prices = () => cart().map((line) => [line.unitPricePesewas, line.priceLevelId]);
async function openSheet(app) {
  if (sheets(app)) return;
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
}
// A level row (0 Retail, 1 Wholesale): the sheet stays open.
async function byHand(app, index) {
  await openSheet(app);
  // Tapping the ticked level changes nothing, so to set that one by hand another is taken first.
  if (marked(app, "data-sale-level")[index].props["aria-pressed"]) {
    marked(app, "data-sale-level")[index === 0 ? 1 : 0].props.onClick();
    await settled(app);
  }
  marked(app, "data-sale-level")[index].props.onClick();
  await settled(app);
}
async function onSell(app, name) {
  await openSheet(app);
  await pick(app, name);
}

const byCustomer = (name) => (app) => onSell(app, name);
for (const [from, before, name, levelId, then] of [
  ["default", null, "Kofi", BASE, "customer"],
  ["default", null, "Ama", "w", "customer"],
  ["customer", byCustomer("Kofi"), "Esi", BASE, "customer"],
  ["customer", byCustomer("Ama"), "Kofi", BASE, "customer"],
  // Set by hand and allowed for the person: it stays, still by hand.
  ["hand", (app) => byHand(app, 1), "Ama", "w", "hand"],
  ["hand", (app) => byHand(app, 0), "Kofi", BASE, "hand"],
  ["hand", (app) => byHand(app, 0), "Ama", BASE, "hand"]
]) {
  test(`Sell, level set by ${from}, ${name} then sells at ${levelId === "w" ? "Wholesale" : "Retail"}: no question`, async () => {
    const app = await start();
    await addMilo(app);
    await before?.(app);
    assert.equal(setBy(), from);
    await onSell(app, name);
    assert.equal(questions(app), 0);
    assert.equal(sheets(app), 0);
    assert.equal(draft().priceLevelId, levelId);
    assert.equal(setBy(), then);
    assert.equal(said(app), `Selling at ${levelId === "w" ? "Wholesale" : "Retail"} prices for ${name}.`);
    assert.deepEqual(prices(), [[levelId === "w" ? 1000 : 1200, levelId]]);
  });
}

test("Sell, set by hand and not allowed for the person: asked after the sheet has closed, and Use takes their level", async () => {
  const app = await start();
  await addMilo(app);
  await byHand(app, 1);
  await onSell(app, "Kofi");
  assert.equal(sheets(app), 0, "the sheet is closed first");
  assert.equal(questions(app), 1);
  assert.match(app.text(), /Use Kofi’s Retail prices\?/);
  const answers = [...walk(nodes(app).find((node) => node.props?.role === "alertdialog"))].filter((node) => node.type === "button");
  assert.deepEqual(answers.map((node) => textOf(node).trim()), ["Use Retail prices", "Keep Wholesale prices"]);
  assert.equal(tileWords(app), "Customer Kofi, Selling at Wholesale", "the person is on the tile behind it");
  assert.deepEqual(prices(), [[1000, "w"]]);

  await answer(app, "Use Retail prices");
  assert.equal(questions(app), 0);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: BASE });
  assert.equal(setBy(), "customer");
  assert.equal(tileWords(app), "Customer Kofi, Selling at Retail");
  assert.equal(said(app), "Selling at Retail prices for Kofi.");
  assert.deepEqual(prices(), [[1200, BASE]]);

  await onSell(app, "Ama");
  assert.equal(questions(app), 0, "the level is now a customer's: the switch is silent");
  assert.deepEqual(prices(), [[1000, "w"]]);
});

test("Sell, Keep: the person at the level as it is, still by hand; removing them asks nothing; the sale saves at it", async () => {
  const app = await start();
  await addMilo(app);
  await byHand(app, 1);
  await onSell(app, "Kofi");
  assert.match(app.text(), /Use Kofi’s Retail prices\?/);
  await answer(app, "Keep Wholesale prices");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(setBy(), "hand");
  assert.deepEqual(prices(), [[1000, "w"]]);
  assert.equal(tileWords(app), "Customer Kofi, Selling at Wholesale");

  await openSheet(app);
  marked(app, "data-remove-customer")[0].props.onClick();
  await settled(app);
  assert.equal(questions(app), 0);
  assert.deepEqual(draft(), { priceLevelId: "w" });
  assert.equal(setBy(), "hand", "removing a customer keeps the level and who set it");

  await onSell(app, "Kofi");
  assert.equal(questions(app), 1, "and so it is asked again");
  await answer(app, "Keep Wholesale prices");
  await app.payThroughReview("Cash");
  await settled(app);
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([sale.amountPesewas, sale.priceLevelId], [1000, "w"]);
  assert.equal((await m.db.customers.get("c-kofi")).priceLevelId, undefined);

  assert.equal(setBy(), "default", "cleared with the draft");
  await onSell(app, "Kofi");
  assert.equal(questions(app), 0);
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: BASE });
});

test("Sell, the phone's back on the question is Keep; after Use the sale saves at the person's level", async () => {
  const app = await start();
  await addMilo(app);
  await byHand(app, 1);
  await onSell(app, "Kofi");
  await app.phoneBack();
  await settled(app);
  assert.equal(questions(app), 0);
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(draft(), { customerId: "c-kofi", priceLevelId: "w" });
  assert.equal(setBy(), "hand");

  await openSheet(app);
  marked(app, "data-remove-customer")[0].props.onClick();
  await settled(app);
  await onSell(app, "Kofi");
  await answer(app, "Use Retail prices");
  await app.payThroughReview("Cash");
  await settled(app);
  const [sale] = await m.db.transactions.toArray();
  assert.deepEqual([sale.amountPesewas, sale.priceLevelId], [1200, BASE]);
});

test("wide: the Sell dialog closes before the question, and Use prices This sale again", async () => {
  const app = await start({ width: 1024 });
  await addMilo(app);
  await byHand(app, 1);
  await onSell(app, "Kofi");
  assert.equal(sheets(app), 0);
  assert.equal(marked(app, "data-wide-dialog").length, 1, "only the question");
  for (const listener of globalThis.window.__listeners.keydown ?? []) listener({ key: "Enter", target: null, preventDefault() {} });
  await settled(app);
  assert.equal(await m.db.transactions.count(), 0, "Enter records nothing under the question");
  await answer(app, "Use Retail prices");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  assert.equal(textOf(nodes(app).find((node) => node.props?.["data-sale-total"] !== undefined)), "Total₵12.00");
});

test("wide: the question on 17 is the wide dialog, and Use prices the sale again", async () => {
  const app = await start({ width: 1024 });
  await addMilo(app);
  await toWholesale(app);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await pick(app, "Kofi");
  assert.equal(marked(app, "data-wide-dialog").length, 1);
  await answer(app, "Use Retail prices");
  assert.equal(marked(app, "data-wide-dialog").length, 0);
  assert.equal(owed(app), "Owed₵12.00");
});

// The next customer takes their start level (28 Dec 2026): on the Sell sheet a level nobody set by hand follows every
// customer chosen, the first or another, by anyone. One set by hand stays while the new customer may buy at it; else
// change_sale_price_level is asked, and without it they sell at their start. Ama and Abena start at Wholesale and may
// buy at Retail too; Kofi only at Retail. Not reachable, so not here: a level nobody set by hand that the first
// customer may not buy at (it is the base), and one set by hand with no customer without the capability (no rows).
// before: a name is a customer chosen, a number a level row tapped. asked: the question, the level as it is.
for (const [role, title, before, name, levelId, by, asked] of [
  ["owner", "first customer, level not by hand, allowed", [], "Ama", "w", "customer"],
  ["owner", "next customer, level not by hand, allowed", ["Kofi"], "Ama", "w", "customer"],
  ["owner", "next customer, level not by hand, not allowed", ["Ama"], "Kofi", BASE, "customer"],
  ["owner", "first customer, level by hand, allowed", [0], "Ama", BASE, "hand"],
  ["owner", "next customer, level by hand, allowed", [0, "Kofi"], "Ama", BASE, "hand"],
  ["owner", "first customer, level by hand, not allowed", [1], "Kofi", "w", "hand", true],
  ["owner", "next customer, level by hand, not allowed", [1, "Ama"], "Kofi", "w", "hand", true],
  ["salesperson", "first customer, level not by hand, allowed", [], "Ama", "w", "customer"],
  ["salesperson", "next customer, level not by hand, allowed", ["Kofi"], "Ama", "w", "customer"],
  ["salesperson", "next customer, level not by hand, not allowed", ["Ama"], "Kofi", BASE, "customer"],
  ["salesperson", "next customer, level by hand, allowed", ["Ama", 0], "Abena", BASE, "hand"],
  ["salesperson", "next customer, level by hand, not allowed", ["Ama", 1], "Kofi", BASE, "customer"]
]) {
  test(`Sell, ${role}, ${title}`, async () => {
    const app = await start({ role });
    await addMilo(app);
    for (const step of before) await (typeof step === "number" ? byHand(app, step) : onSell(app, step));
    await onSell(app, name);
    assert.equal(questions(app), asked ? 1 : 0);
    assert.equal(sheets(app), 0);
    assert.deepEqual(draft(), { customerId: `c-${name.toLowerCase()}`, priceLevelId: levelId });
    assert.equal(setBy(), by);
    assert.deepEqual(prices(), [[levelId === "w" ? 1000 : 1200, levelId]]);
  });
}
