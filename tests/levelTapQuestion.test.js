import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// A level tapped AFTER the customer (the owner's phone check, 28 Dec 2026): whenever a tap would put the sale, or one
// line of it, at a level the customer may not buy at, `Use {name}'s {level} prices?` is asked, whichever was chosen
// first and every time. Ben may buy at Wholesale only; Milo is 12 at Retail, 10 at Wholesale, 8 at Distributor, 7 at Bulk.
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
const questions = (app) => nodes(app).filter((node) => node.props?.role === "alertdialog").length;
const sheets = (app) => marked(app, "data-customer-sheet").length;

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function start({ role = "owner", width } = {}) {
  await m.db.priceLevels.bulkAdd([level(BASE, null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2), level("b", "Bulk", 3)]);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  for (const [id, priceLevelId, pricePesewas] of [["m-w", "w", 1000], ["m-d", "d", 800], ["m-b", "b", 700]]) {
    await m.db.itemPrices.add({ id, productId: milo.id, priceLevelId, pricePesewas, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  }
  await m.db.customers.add({ id: "c-ben", name: "Ben", nameLower: "ben", phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, priceLevelId: "w" });
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await settled(app);
  await settled(app);
  nodes(app).find((node) => node.props?.["data-item-tile"] === "Milo").props.onClick();
  await settled(app);
  return app;
}
async function back(app) {
  await app.phoneBack();
  await settled(app);
}
async function openSheet(app) {
  if (sheets(app)) return;
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
}
async function pickBen(app) {
  await openSheet(app);
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes("Ben")).props.onClick();
  await settled(app);
}
// A level row of the Customer sheet tapped; the sheet and the question are left as the tap left them.
async function tapLevel(app, name) {
  await openSheet(app);
  marked(app, "data-sale-level").find((node) => textOf(node).trim() === name).props.onClick();
  await settled(app);
}
// What a tap did: was it asked, and where is the sale. Then whatever it opened is closed with the phone's Back.
async function seen(app, name) {
  await tapLevel(app, name);
  const what = [questions(app), draft().priceLevelId];
  if (questions(app) || sheets(app)) await back(app);
  return what;
}

// THE TABLE. Abena starts at Wholesale and may buy at Bulk too; Distributor is the one Abena may not buy at.
// Settle only (no reload): reading the queries again would mount the lines again and close what is open in them.
async function quiet(app) {
  await app.settle();
  await app.settle();
}
const action = (app, mark) => [...walk(app.view.tree)].find((node) => node.props?.[mark] !== undefined && typeof node.props.onClick === "function");
const own = () => Object.values(globalThis.__posSaleDraft.get().saleLineLevels ?? {});
const milo = () => globalThis.__posSaleDraft.get().SellWithItems.saleItems[0];
const setBy = () => globalThis.__posSaleDraft.get().saleLevelOrigin?.by ?? "default";
const sale = () => [draft().priceLevelId ?? BASE, setBy()];
const line = () => [milo().priceLevelId, own()[0] ?? "follows"];
const dialog = (app) => nodes(app).find((node) => node.props?.role === "alertdialog");
const answers = (app) => (dialog(app) ? [...walk(dialog(app))].filter((node) => node.type === "button") : []);
const words = (app) => answers(app).map((node) => textOf(node).trim());
async function answer(app, how) {
  if (how === "Back") await app.phoneBack();
  else answers(app)[how === "Use" ? 0 : 1].props.onClick();
  await quiet(app);
  assert.equal(questions(app), 0, `${how}: the question is gone`);
}
async function abena() {
  await m.db.customers.add({ id: "c-abena", name: "Abena", nameLower: "abena", phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, priceLevelId: "w", allowedPriceLevelIds: ["w", "b"] });
}
async function toSell(app) {
  while (marked(app, "data-sale-sheet").length || sheets(app)) await back(app);
}
// An empty sale with one Milo in it.
async function fresh(app) {
  await toSell(app);
  globalThis.__posSaleDraft.reset();
  await settled(app);
  nodes(app).find((node) => node.props?.["data-item-tile"] === "Milo").props.onClick();
  await settled(app);
}
async function pick(app, name) {
  await toSell(app);
  await openSheet(app);
  nodes(app).find((node) => node.type === "button" && node.props["aria-pressed"] !== undefined && node.props["data-sale-level"] === undefined && textOf(node).includes(name)).props.onClick();
  await settled(app);
}
async function saleAt(app, name) {
  await toSell(app);
  await tapLevel(app, name);
  assert.equal(questions(app), 0, `${name} on the sheet: no question`);
  await toSell(app);
}
async function removeCustomer(app) {
  await toSell(app);
  await openSheet(app);
  action(app, "data-remove-customer").props.onClick();
  await settled(app);
  await toSell(app);
}
async function tapLine(app, name) {
  const summary = action(app, "data-sale-summary");
  if (summary && !marked(app, "data-sale-sheet").length) {
    summary.props.onClick();
    await settled(app);
  }
  if (!marked(app, "data-line-level").length) {
    marked(app, "data-line-tag").find((node) => node.type === "button").props.onClick();
    await quiet(app);
  }
  marked(app, "data-line-level").find((node) => textOf([...walk(node)].find((child) => child.props?.["data-line-level-name"] !== undefined)) === name).props.onClick();
  await quiet(app);
}
async function leaveSell(app) {
  await toSell(app);
  await app.tab("Items");
  await app.tab("Sell");
  await settled(app);
}
const ASKED = ["Use Wholesale prices", "Keep Distributor prices"];

test("customer first, the Customer sheet: asked only for a level not allowed, every time, and nothing moves before an answer", async () => {
  await abena();
  const app = await start();
  await fresh(app);
  await pick(app, "Abena");
  assert.deepEqual(sale(), ["w", "customer"]);
  // The start level is ticked: nothing happens. The base and another allowed level apply at once, twice over.
  for (const [name, expected] of [["Wholesale", ["w", "customer"]], ["Retail", [BASE, "hand"]], ["Wholesale", ["w", "hand"]], ["Bulk", ["b", "hand"]], ["Retail", [BASE, "hand"]], ["Bulk", ["b", "hand"]]]) {
    await saleAt(app, name);
    assert.deepEqual(sale(), expected, name);
  }
  for (const [how, after] of [["Back", ["w", "hand"]], ["Use", ["w", "customer"]], ["Keep", ["d", "hand"]]]) {
    for (const turn of [1, 2]) {
      await saleAt(app, "Wholesale");
      const before = sale();
      await tapLevel(app, "Distributor");
      assert.deepEqual([questions(app), sheets(app), words(app)], [1, 0, ASKED], `${how} ${turn}: the sheet closes and asks`);
      assert.match(app.text(), /Use Abena’s Wholesale prices\?/);
      assert.deepEqual(sale(), before, `${how} ${turn}: nothing has moved`);
      await answer(app, how);
      assert.deepEqual(sale(), how === "Back" ? before : after, `${how} ${turn}`);
      assert.equal(draft().customerId, "c-abena");
    }
  }
  assert.equal(textOf(marked(app, "data-sale-said")[0]), "Selling at Distributor");
  assert.deepEqual((await m.db.customers.get("c-abena")).allowedPriceLevelIds, ["w", "b"], "Keep is for this sale only");
  await saleAt(app, "Wholesale");
  await leaveSell(app);
  await tapLevel(app, "Distributor");
  assert.deepEqual([questions(app), sale()[0]], [1, "w"], "after leaving Sell");
});

test("customer first, a sale line: the same words, for that line only", async () => {
  await abena();
  const app = await start();
  await fresh(app);
  await pick(app, "Abena");
  for (const [name, expected] of [["Wholesale", ["w", "follows"]], ["Retail", [BASE, BASE]], ["Bulk", ["b", "b"]], ["Retail", [BASE, BASE]], ["Bulk", ["b", "b"]]]) {
    await tapLine(app, name);
    assert.deepEqual([questions(app), line()], [0, expected], name);
  }
  for (const [how, after] of [["Back", ["w", "follows"]], ["Use", ["w", "follows"]], ["Keep", ["d", "d"]]]) {
    for (const turn of [1, 2]) {
      await tapLine(app, "Wholesale");
      await tapLine(app, "Distributor");
      assert.deepEqual([questions(app), words(app), line()], [1, ASKED, ["w", "follows"]], `${how} ${turn}`);
      await answer(app, how);
      assert.deepEqual([line(), sale()], [after, ["w", "customer"]], `${how} ${turn}: the sale stays`);
      // Back: as before the tap, the line still unfolded. An answer folds it and says the level.
      assert.equal(marked(app, "data-line-levels").length, how === "Back" ? 1 : 0, how);
      if (how !== "Back") assert.equal(textOf(marked(app, "data-line-level-said")[0]), `Selling at ${how === "Use" ? "Wholesale" : "Distributor"}`);
    }
  }
  await tapLine(app, "Wholesale");
  await leaveSell(app);
  await tapLine(app, "Distributor");
  assert.deepEqual([questions(app), line()], [1, ["w", "follows"]], "after leaving Sell");
  await answer(app, "Back");

  // The sale at another level than Abena's start: Use gives the line Abena's start level as its own.
  await saleAt(app, "Retail");
  await tapLine(app, "Distributor");
  await answer(app, "Use");
  assert.deepEqual([line(), sale()[0]], [["w", "w"], BASE]);
  // The sale kept at the level not allowed: a line tapped back to it is asked about again.
  await saleAt(app, "Wholesale");
  await tapLevel(app, "Distributor");
  await answer(app, "Keep");
  await toSell(app);
  await tapLine(app, "Bulk");
  await tapLine(app, "Distributor");
  assert.equal(questions(app), 1);
  await answer(app, "Keep");
  assert.deepEqual(line(), ["d", "follows"]);
});

test("level first, then the customer (the sheet): asked only when not allowed, and again the next time", async () => {
  await abena();
  const app = await start();
  for (const [name, asked, after] of [["Retail", false, BASE], ["Wholesale", false, "w"], ["Bulk", false, "b"], ["Distributor", true, null]]) {
    for (const how of asked ? ["Use", "Keep", "Back"] : [null]) {
      await fresh(app);
      for (const turn of [1, 2]) {
        // A level set by hand, with no customer: never a question.
        if (turn === 2) await removeCustomer(app);
        await saleAt(app, "Wholesale");
        if (name === "Retail") await saleAt(app, "Retail");
        if (name !== "Wholesale" && name !== "Retail") await saleAt(app, name);
        if (turn === 2) await leaveSell(app);
        await pick(app, "Abena");
        assert.deepEqual([questions(app), words(app)], asked ? [1, ASKED] : [0, []], `${name} ${turn}`);
        if (asked) await answer(app, how);
        // ITEM 0: here the person is already chosen, so Back is Keep.
        assert.equal(sale()[0], after ?? (how === "Use" ? "w" : "d"), `${name} ${how} ${turn}`);
      }
    }
  }
});

test("level first, then the customer (a line): asked only when not allowed, and again the next time", async () => {
  await abena();
  const app = await start();
  for (const [name, asked, after] of [["Retail", false, [BASE, BASE]], ["Wholesale", false, ["w", "follows"]], ["Bulk", false, ["b", "b"]], ["Distributor", true, null]]) {
    for (const how of asked ? ["Use", "Keep", "Back"] : [null]) {
      await fresh(app);
      await saleAt(app, "Wholesale");
      for (const turn of [1, 2]) {
        if (turn === 2) await removeCustomer(app);
        await tapLine(app, name);
        assert.equal(questions(app), 0, "no customer: no question");
        if (turn === 2) await leaveSell(app);
        await pick(app, "Abena");
        assert.deepEqual([questions(app), words(app)], asked ? [1, ASKED] : [0, []], `${name} ${turn}`);
        if (asked) await answer(app, how);
        assert.deepEqual(line(), after ?? (how === "Use" ? ["w", "follows"] : ["d", "d"]), `${name} ${how} ${turn}`);
      }
    }
  }
});

test("Ben given Distributor on their form in between: no more question, on the sheet or on a line", async () => {
  const app = await start();
  await pickBen(app);
  await tapLevel(app, "Distributor");
  assert.equal(questions(app), 1);
  await answer(app, "Back");
  await toSell(app);
  await openSheet(app);
  action(app, "data-edit-sale-customer").props.onClick({ currentTarget: { focus() {} } });
  await quiet(app);
  [...walk(app.view.tree)].find((node) => node.props?.["data-price-level-choice"] === "d" && typeof node.props.onClick === "function").props.onClick();
  await quiet(app);
  nodes(app).find((node) => node.type === "form" && node.props["data-customer-form"] !== undefined).props.onSubmit({ preventDefault() {} });
  await quiet(app);
  await quiet(app);
  assert.deepEqual((await m.db.customers.get("c-ben")).allowedPriceLevelIds, ["w", "d"]);
  await toSell(app);
  await settled(app);
  await saleAt(app, "Distributor");
  assert.equal(sale()[0], "d");
  await saleAt(app, "Wholesale");
  await tapLine(app, "Distributor");
  assert.deepEqual([questions(app), line()], [0, ["d", "d"]]);
});

test("the owner's three steps, then after leaving Sell and after reopening the sheet: asked each time", async () => {
  const app = await start();
  const steps = [];
  // (a) Distributor by hand, then Ben.
  await tapLevel(app, "Distributor");
  await back(app);
  await pickBen(app);
  steps.push(["a: Distributor, then Ben", questions(app), draft().priceLevelId]);
  await app.tap("Use Wholesale prices");
  await settled(app);
  // (b) and (c): Ben is the customer.
  steps.push(["b: then Distributor", ...await seen(app, "Distributor")]);
  steps.push(["c: then Bulk", ...await seen(app, "Bulk")]);
  await app.tab("Items");
  await app.tab("Sell");
  await settled(app);
  steps.push(["after leaving Sell", ...await seen(app, "Distributor")]);
  steps.push(["the sheet reopened", ...await seen(app, "Distributor")]);
  assert.deepEqual(steps, [
    ["a: Distributor, then Ben", 1, "d"],
    ["b: then Distributor", 1, "w"],
    ["c: then Bulk", 1, "w"],
    ["after leaving Sell", 1, "w"],
    ["the sheet reopened", 1, "w"]
  ]);
});
