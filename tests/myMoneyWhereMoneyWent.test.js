import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { formatGhs } from "../src/lib/money.js";
import { SUPPLIER_CATEGORIES } from "../src/utils/suppliers.js";
import { spentByCategory, spentCategoryOf, tieToFigure } from "../src/pos/myMoneyBreakdowns.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { sale, supplier } from "./helpers/builders.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// M2a item 3, wiring 33 WHERE THE MONEY WENT: Money spent grouped by the real categories from the code
// (supplier payments are Stock, undone payments are taken off, spending with no category is Other),
// biggest first, ties by name; the Total equals Money spent to the pesewa.

const DAY = 86400000;
// Wednesday 18 Nov 2026, 15:00 local. This week: Mon 16 Nov to Sun 22 Nov; this month: November.
const NOW = new Date("2026-11-18T15:00:00");

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});
beforeEach(async () => {
  setLiveQuery(null);
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments"].map((name) => db.table(name).clear()));
});

const expense = (id, createdAt, amountPesewas, fields = {}) => ({
  id, type: "expense", amountPesewas, total_amount: amountPesewas, paidAmountPesewas: amountPesewas, payMethod: "cash", createdAt, updatedAt: createdAt, ...fields
});

// Several categories, a refund, a supplier payment, a stock purchase partly on credit, spending with no
// category and with a category not on the list, an undone expense, and spending on the first and last
// second of each period (plus one second outside on both sides).
async function seed(period, tag) {
  const { start, end } = period;
  const mid = start + Math.floor((end - start) / 2);
  await db.suppliers.put(supplier({ id: "sup1", name: "Yaw Wholesale", createdAt: start - 30 * DAY, updatedAt: start - 30 * DAY }));
  const rows = [
    expense(`${tag}-first`, start, 1200, { category: "transport" }), // first second
    expense(`${tag}-last`, end - 1, 3300, { category: "rent", payMethod: "momo" }), // last second
    expense(`${tag}-before`, start - 1, 99900, { category: "rent" }), // outside
    expense(`${tag}-after`, end, 88800, { category: "transport" }), // outside
    expense(`${tag}-stock`, mid, 6000, { category: "stock", paidAmountPesewas: 1000, owedAmountPesewas: 5000, supplierId: "sup1", payBy: "" }),
    { id: `${tag}-pay`, type: "supplier_payment", supplierId: "sup1", amountPesewas: 2000, total_amount: 2000, payMethod: "momo", createdAt: mid + 1, updatedAt: mid + 1 },
    expense(`${tag}-power`, mid + 2, 1500, { category: "utilities" }),
    expense(`${tag}-refund`, mid + 3, 700, { category: "refund" }),
    expense(`${tag}-nocat`, mid + 4, 450, { category: undefined, payMethod: undefined }), // old: no category, no method
    expense(`${tag}-odd`, mid + 5, 250, { category: "misc" }), // not a category in the code
    expense(`${tag}-other`, mid + 6, 300, { category: "other" }),
    expense(`${tag}-undone`, mid + 7, 5000, { category: "transport" }),
    { id: `${tag}-undo`, type: "income_reversal", reversalOfTransactionId: `${tag}-undone`, amountPesewas: 5000, total_amount: 5000, createdAt: mid + 8, updatedAt: mid + 8 },
    { ...sale({ amountPesewas: 9000, createdAt: mid + 9 }), id: `${tag}-sale` }
  ];
  await db.transactions.bulkPut(rows);
}

// transport 1200, rent 3300, stock 1000 + 2000, utilities 1500, refund 700, other 450 + 250 + 300.
const EXPECTED = { stock: 3000, rent: 3300, utilities: 1500, transport: 1200, other: 1000, refund: 700 };

function checkTotal(report, at) {
  const { summary, spending } = report;
  const sum = spending.rows.reduce((total, row) => total + row.pesewas, 0);
  assert.equal(summary.moneySpent, Object.values(EXPECTED).reduce((a, b) => a + b, 0), `${at}: Money spent`);
  assert.equal(sum, summary.moneySpent, `${at}: the rows add up to Money spent`);
  assert.equal(spending.total, summary.moneySpent, `${at}: the Total is Money spent`);
  assert.equal(spending.matches, true);
  assert.deepEqual(Object.fromEntries(spending.rows.map((row) => [row.category, row.pesewas])), EXPECTED, `${at}: per category`);
  for (const row of spending.rows) assert.ok(SUPPLIER_CATEGORIES.includes(row.category), `${at}: ${row.category} is a category from the code`);
  for (let index = 1; index < spending.rows.length; index += 1) {
    const [a, b] = [spending.rows[index - 1], spending.rows[index]];
    assert.ok(a.pesewas > b.pesewas || (a.pesewas === b.pesewas && a.name.localeCompare(b.name) <= 0), `${at}: biggest first, ties by name`);
  }
}

test("the Total equals Money spent for This week, This month and a custom range", async () => {
  const week = buildMyMoneyPeriod("week", NOW);
  await seed(week, "w");
  checkTotal(await loadMyMoneyReport({ period: "week", now: NOW }), "This week");

  await db.transactions.clear();
  const month = buildMyMoneyPeriod("month", NOW);
  await seed(month, "m");
  checkTotal(await loadMyMoneyReport({ period: "month", now: NOW }), "This month");

  await db.transactions.clear();
  const range = buildMyMoneyPeriod("custom", NOW, { from: "2026-11-03", to: "2026-11-12" });
  await seed(range, "r");
  checkTotal(await loadMyMoneyReport({ period: range, now: NOW }), "Custom range");
});

test("categories come from the code: supplier payments are Stock, no or unknown category is Other", () => {
  assert.equal(spentCategoryOf({ type: "supplier_payment" }), "stock");
  assert.equal(spentCategoryOf({ type: "expense" }), "other");
  assert.equal(spentCategoryOf({ type: "expense", category: "misc" }), "other");
  assert.equal(spentCategoryOf({ type: "expense", category: "rent" }), "rent");
  assert.deepEqual(spentByCategory([]), []);
  assert.deepEqual(spentByCategory([expense("a", 1, 100, { category: "rent" }), { id: "u", type: "income_reversal", reversalOfTransactionId: "a" }]), [], "an undone payment leaves no row");
});

test("rows that do not add up: the figure is the Total and the problem is logged", () => {
  const original = console.error;
  const logged = [];
  console.error = (message) => logged.push(message);
  try {
    assert.deepEqual(tieToFigure([{ pesewas: 100 }, { pesewas: 50 }], 150, "x"), { total: 150, matches: true });
    assert.equal(logged.length, 0);
    assert.deepEqual(tieToFigure([{ pesewas: 100 }], 150, "Where the money went"), { total: 150, matches: false });
    assert.equal(logged.length, 1);
    assert.match(logged[0], /Where the money went/);
  } finally {
    console.error = original;
  }
});

// ---- the screen -----------------------------------------------------------------------------------------

function screenReport(spending, hideAmounts = false) {
  return {
    summary: {
      moneyIn: 6000, cashIn: 3500, momoIn: 2500, collectedIn: 0, givenOnCredit: 0, corrected: 0,
      moneySpent: spending.total, spentStock: 0, spentOther: 0, spentCash: spending.total, spentMomo: 0, spentUnrecorded: 0,
      cashShouldHave: 0, momoShouldHave: 0, moneyLeft: 0, sales: 5000, stockBought: 0, otherCosts: 0, profit: 0
    },
    spending,
    uncounted: { sales: 0, other: 0 }, hideAmounts, showProfit: true, averageProfitPesewas: null, debtPesewas: 0, supplierBalancePesewas: 0
  };
}
async function mount(report) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => report);
  return render({ type: MyMoney, props: { onNavigate() {} } });
}
const section = (view) => [...walk(view.tree)].find((node) => node.props?.["data-card"] === "where-money-went");
const bars = (view) => [...walk(section(view))].filter((node) => node.props?.["data-bar"] !== undefined);

const SPENDING = {
  rows: [
    { category: "stock", name: "Stock", pesewas: 400000 },
    { category: "rent", name: "Rent", pesewas: 1000 },
    { category: "transport", name: "Transport", pesewas: 1000 },
    { category: "refund", name: "Refund", pesewas: 1 }
  ],
  total: 402001,
  matches: true
};

test("33: Where the money went comes after the existing cards: heading, Biggest first, rows with thin bars, then Total", async () => {
  const view = await mount(screenReport(SPENDING));
  const text = textOf(section(view));
  assert.ok(text.startsWith("Where the money wentBiggest first"), text);
  assert.ok(text.includes(`Stock${formatGhs(400000)}Rent${formatGhs(1000)}Transport${formatGhs(1000)}Refund${formatGhs(1)}`));
  assert.ok(text.endsWith(`Total${formatGhs(402001)}`));
  assert.doesNotMatch(text, /%/, "no percentages");
  const all = [...walk(view.tree)].map((node) => node.props?.["data-card"]).filter(Boolean);
  assert.ok(all.indexOf("where-money-went") > all.indexOf("money-spent"), "after the existing cards");
  // Each bar takes row.pesewas shares of the line and leaves biggest − row.pesewas: scaled to the biggest.
  const shares = bars(view).map((bar) => bar.props.children.map((part) => part.props.style.flexGrow));
  assert.deepEqual(shares, [[400000, 0], [1000, 399000], [1000, 399000], [1, 399999]], "scaled to the biggest row");
  for (const bar of bars(view)) {
    assert.equal(bar.props["aria-hidden"], "true");
    const [fill] = bar.props.children;
    assert.match(fill.props.className, /\bh-2\b/, "8px");
    assert.match(fill.props.className, /min-w-\[2px\]/, "never under 2px");
    assert.match(fill.props.className, /(^|\s)bg-chart-spent(\s|$)/);
  }
  for (const row of [...walk(section(view))].filter((node) => node.props?.["data-spent-row"])) assert.deepEqual([row.type, row.props["data-strip"], /\bh-11\b/.test(row.props.className)], ["tr", "read", true], "strips, 44px or taller (rules_global.strips)");
});

test("33: Where the money went with nothing spent: the heading and one grey line", async () => {
  const view = await mount(screenReport({ rows: [], total: 0, matches: true }));
  assert.equal(textOf(section(view)), "Where the money wentNo money spent in this period.");
});

test("33: Hide amounts: dots for every amount, no bars, one grey line Amounts are hidden; the names stay", async () => {
  const view = await mount(screenReport(SPENDING, true));
  const text = textOf(section(view));
  assert.equal(bars(view).length, 0, "no bars");
  assert.match(text, /Amounts are hidden/);
  assert.match(text, /Stock.*Rent.*Transport.*Refund.*Total/);
  assert.doesNotMatch(text, /[0-9]/, "no amount");
  const hiddenAmounts = [...walk(section(view))].filter((node) => node.props?.["data-hidden-amount"] !== undefined);
  assert.equal(hiddenAmounts.length, 5, "four rows and the Total");
  for (const node of [...walk(section(view))]) assert.doesNotMatch(String(node.props?.["aria-label"] ?? ""), /[0-9]/, "no amount in an accessible name");
});

test("33: the Total shows the Money spent figure even if the rows were to differ", async () => {
  const view = await mount(screenReport({ ...SPENDING, total: 500000, matches: false }));
  assert.ok(textOf(section(view)).endsWith(`Total${formatGhs(500000)}`));
});
