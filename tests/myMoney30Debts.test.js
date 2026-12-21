import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { posText } from "../src/pos/i18n.js";
import { screenMoney } from "./helpers/money.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// My money (33) through the real app with 30 open debts, one person holding two of them: "Given on credit"
// is what the sales gave, "Still owed to you now" is every open debt, and See who lists that person once
// with their total. The app adds a person's new sale to their open debt, so the second debt is written
// straight into the database (a sale cannot make it).

const all = (tree, match) => [...walk(tree)].filter((node) => node.props && match(node));
const first = (tree, match) => all(tree, match)[0];

const amounts = Array.from({ length: 30 }, (_, n) => 1000 + n * 100);
const GIVEN = amounts.reduce((sum, amount) => sum + amount, 0);
const SECOND_DEBT = 777;
const OWED = GIVEN + SECOND_DEBT;
const TWICE = "Person 00";

// The screens read the real database, as in roleApp.js, but a time in ms is left out of a query's key: the
// test renderer's useMemo runs on every render, so My money's `now` dep would be a new query each time and
// the screen would stay on Loading.
function queriesWithoutClock() {
  const answers = new Map();
  setLiveQuery((deps, query) => {
    const key = `${query}|${JSON.stringify(deps.filter((dep) => !(typeof dep === "number" && dep > 1e12)))}`;
    if (!answers.has(key)) {
      answers.set(key, undefined);
      Promise.resolve(query()).then((value) => answers.set(key, value), () => {});
    }
    return answers.get(key);
  });
}

let m;
let shopId;
let app;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  const ids = [];
  for (const [n, amountPesewas] of amounts.entries()) {
    ids.push((await m.debts.recordCreditSale({ name: `Person ${String(n).padStart(2, "0")}`, amountPesewas })).debtId);
  }
  const debt = await m.db.debts.get(ids[0]);
  await m.db.debts.add({ ...debt, id: "second-debt", amountPesewas: SECOND_DEBT, balancePesewas: SECOND_DEBT });
});
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`My money with 30 people owing, one with two debts (${where})`, { timeout: 120_000 }, async () => {
    assert.equal((await m.db.debts.where("status").equals("unpaid").count()), 31, "31 open debts");
    app = await openAs(m, shopId, "owner", { width });
    queriesWithoutClock();
    await goTo(app, "MyMoney");
    assert.equal(app.route, "MyMoney");

    const credit = first(app.view.tree, (node) => node.props["data-row"] === "on-credit");
    assert.ok(credit, `the Given on credit row: ${app.text().slice(0, 300)}`);
    assert.equal(textOf(credit), `${posText("money.onCredit")}${screenMoney(GIVEN)}`);

    const tiles = first(app.view.tree, (node) => node.props["data-tiles"] !== undefined);
    assert.ok(textOf(tiles).startsWith(`${posText("money.owedToYou")}${screenMoney(OWED)}`), textOf(tiles));

    // See who: the owed list, with every page loaded.
    await goTo(app, "PeopleWhoOweYou");
    assert.equal(textOf(first(app.view.tree, (node) => node.props["data-owed-total"] !== undefined)), screenMoney(OWED));
    // rules_global.list_limit: five more each tap; the next page is loaded once the 25 loaded people show.
    for (let tap = 0; tap < 5; tap += 1) await app.tap("Show more");
    // The phone's person rows, or the wide list's.
    const people = all(app.view.tree, (node) => node.props[width ? "data-owed-row" : "data-person-open"] !== undefined);
    assert.equal(people.length, 30, "30 people, not 31 debts");
    const rows = people.filter((node) => textOf(node).includes(TWICE));
    assert.equal(rows.length, 1, `${TWICE} is listed once`);
    assert.equal(textOf(first(rows[0], (node) => node.props["data-party-amount"] !== undefined)), screenMoney(amounts[0] + SECOND_DEBT), "with the person’s total");
  });
}
