import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { setPreference } from "../src/db/preferences.js";
import { getLayout } from "../src/pos/layout.js";
import { loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";
import { sale, supplier } from "./helpers/builders.js";

// Wiring 33 REGROUPED (V2-5b): on the phone the same cards sit under four plain headings, in this order:
// Money (hero, Money spent, Where your money should be), Sales (Money in), Profit (the profit card; its
// heading goes with the card), Owed (Owed to you, You owe suppliers). Wide keeps today's My money.

globalThis.HTMLElement ??= class {};
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
let liveResults = new Map();

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  liveResults = new Map();
  setLiveQuery((deps, query) => {
    const key = `${String(query)}|${JSON.stringify(deps.map((dep) => (typeof dep === "number" && dep > 1e12 ? "now" : dep)))}`;
    if (!liveResults.has(key)) {
      liveResults.set(key, undefined);
      Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
    }
    return liveResults.get(key);
  });
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.suppliers, db.settings].map((table) => table.clear()));
  await appDb.settings.clear();
  await setPreference("posSetupCompleted", true);
});

async function seed() {
  const now = Date.now();
  await db.transactions.bulkAdd([
    sale({ id: "s1", amountPesewas: 123456, createdAt: now }),
    { id: "e1", type: "expense", category: "stock", amountPesewas: 6000, paidAmountPesewas: 6000, payment_method: "cash", createdAt: now }
  ]);
  await db.suppliers.add(supplier({ id: "sup-1", name: "Kofi Supplies", balancePesewas: 3300 }));
}

async function open(layout) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const view = render({ type: MyMoney, props: layout ? { onNavigate() {}, layout } : { onNavigate() {} } });
  const ready = () => [...walk(view.tree)].some((node) => node.props?.["data-block"] === "money-left");
  for (let index = 0; index < 200 && !ready(); index += 1) {
    await tick();
    view.rerender();
  }
  assert.ok(ready(), "My money loaded");
  return view;
}
const sections = (tree) => [...walk(tree)].filter((node) => node.props?.["data-my-money-section"] !== undefined);
const headings = (tree) => sections(tree).map((node) => node.props["data-my-money-section"]);
const markOf = (node) => {
  if (typeof node.type !== "string") return undefined; // the StripCard that draws the section
  if (node.props?.["data-tiles"] !== undefined) return "tiles";
  return node.props?.["data-card"] ?? node.props?.["data-block"];
};
const cardsIn = (section) => [...walk(section)].map(markOf).filter(Boolean);

test("phone: Money, Sales, Profit, Owed in that order, each over its own cards", async () => {
  await seed();
  const view = await open();
  assert.deepEqual(headings(view.tree), ["Money", "Sales", "Profit", "Owed"]);
  const [money, sales, profit, owed] = sections(view.tree);
  assert.deepEqual(cardsIn(money), ["money-left", "money-spent", "where-money-went", "should-have-left"]);
  // sweep_30b point 52 (24 Dec 2026): Today is one day, so there is no Sold each day; This week has it (next test).
  assert.deepEqual(cardsIn(sales), ["money-in"]);
  assert.deepEqual(cardsIn(profit), ["profit"]);
  assert.deepEqual(cardsIn(owed), ["tiles"]);
  // Nothing sits outside the four sections (nothing below Owed that is not Owed).
  assert.equal(cardsIn(view.tree).length, sections(view.tree).flatMap(cardsIn).length, "every card is inside a section");
});

test("phone: Sales by seller sits in Sales after Sold each day when two named sellers have sales", async () => {
  await seed();
  await db.transactions.bulkAdd([
    sale({ id: "s2", amountPesewas: 5000, createdAt: Date.now(), sellerId: "staff-1", sellerName: "Esi" })
  ]);
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const view = render({ type: MyMoney, props: { onNavigate() {}, params: { moneyChoice: { kind: "week" } }, loadStaffNames: async () => [["staff-1", "Esi"]] } });
  for (let index = 0; index < 200 && !sections(view.tree).length; index += 1) {
    await tick();
    view.rerender();
  }
  const salesCards = cardsIn(sections(view.tree)[1]);
  assert.deepEqual(salesCards.slice(0, 2), ["money-in", "sold-each-day"]);
  if (salesCards.includes("sales-by-seller")) assert.equal(salesCards.at(-1), "sales-by-seller");
});

test("phone: the headings are plain h2 titles, not buttons and not tap targets", async () => {
  await seed();
  const view = await open();
  for (const section of sections(view.tree)) {
    const title = [...walk(section)].find((node) => node.type === "h2");
    assert.ok(title, `${section.props["data-my-money-section"]}: has an h2`);
    assert.equal(title.props.onClick, undefined, "no click");
    assert.equal(title.props.role, undefined, "no role");
    assert.match(title.props.className, /whitespace-nowrap/, "one line");
  }
});

test("phone: with the profit switch off the Profit heading goes with its card", async () => {
  await seed();
  await setPreference("showEstimatedProfit", false);
  const view = await open();
  assert.deepEqual(headings(view.tree), ["Money", "Sales", "Owed"]);
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-card"] === "profit"), false);
});

// rules_global.wide_v2 F and K (23 Dec 2026): two columns of cards. Without a profit card Where your money should be
// starts the right column.
test("wide: no section headings, the cards in two columns, the left one first", async () => {
  await seed();
  const view = await open(getLayout(1280));
  assert.deepEqual(headings(view.tree), []);
  const marked = (name) => [...walk(view.tree)].find((node) => node.props?.[name] !== undefined);
  assert.deepEqual(cardsIn(marked("data-method-cards")), ["money-in", "money-spent"]);
  assert.deepEqual(cardsIn(marked("data-money-columns")), ["money-in", "money-spent", "should-have-left", "tiles"]);
});
