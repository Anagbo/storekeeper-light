import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { sale } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The two money cards of What sells (rules_global.analysis_5_6) on the real PosApp, with records the app's own
// saves made. The clock stands at Saturday 19 December 2026, 10:15:30, so the cut is checked to the second.
const NOW = "2026-12-19T10:15:30";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
let m;
let shopId;
let app;

beforeEach(async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date(NOW).getTime() });
  ({ m, shopId } = await freshShop());
});
afterEach(() => {
  close();
  mock.timers.reset();
});
function close() {
  app?.unmount();
  app?.restoreConsole();
  app = null;
}

const at = (text) => new Date(text).getTime();
const cash = (time, amountPesewas) => m.sales.recordCashSale({ amountPesewas, attemptId: time, now: at(time) });

// By hand. Today: 100.00 cash; 50.00 on credit with 20.00 paid by MoMo. Yesterday: 80.00 cash at this very
// second of the day, 500.00 half a minute later. November: 30.00 + 10.00 split on the 19th at 10:00, 900.00
// cash an hour later. Nothing before November.
async function shop() {
  await cash("2026-12-19T09:00:00", 10_000);
  await m.db.transactions.add({
    ...sale({ type: "installment_sale", amountPesewas: 5_000, paymentType: "credit", payment_method: "momo", momoReceivedPesewas: 2_000, creditExtendedPesewas: 3_000, createdAt: at("2026-12-19T10:00:00") }),
    shopId
  });
  await cash("2026-12-18T10:15:30", 8_000);
  await cash("2026-12-18T10:16:00", 50_000);
  await m.sales.recordCashSale({ amountPesewas: 4_000, cashReceivedPesewas: 3_000, momoReceivedPesewas: 1_000, attemptId: "split", now: at("2026-11-19T10:00:00") });
  await cash("2026-11-19T11:00:00", 90_000);
}
const TODAY = {
  sales: [["19 Dec", "₵150.00"], ["18 Dec", "₵80.00"]],
  moneyIn: [["19 Dec", "₵120.00"], ["18 Dec", "₵80.00"]],
  paid: [["Cash", "₵100.00"], ["MoMo", "₵20.00"], ["Owe", "₵30.00"]],
  total: "Total ₵150.00"
};
const ZERO = "₵0.00";

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = (name) => marked("data-money-card").find((node) => node.props["data-money-card"] === name);
const list = (name) => marked("data-what-sells-list").find((node) => node.props["data-what-sells-list"] === name);
const lines = (tree) => marked("data-money-line", tree).map((line) => {
  // How sales were paid is in strips, Against the period before is not.
  const strip = marked("data-row-name", line)[0];
  const [name, amount] = strip ? [strip, marked("data-row-fact", line)[0]] : [[...walk(line)].filter((node) => node.type === "span")[1], [...walk(line)].find((node) => node.type === "strong")];
  return [clean(name), clean(amount)];
});
const figure = (name) => lines(marked("data-money-row", card("before")).find((node) => node.props["data-money-row"] === name));
const shows = () => ({ sales: figure("sales"), moneyIn: figure("moneyIn"), paid: lines(card("paid")), total: marked("data-money-total", card("paid"))[0].props.children.map(clean).join(" ") });
// The coloured part and the rest of each bar, in pesewas.
const bars = (tree) => marked("data-bar", tree).map((bar) => [...walk(bar)].filter((node) => node.type === "span" && node.props.style).map((node) => node.props.style.flexGrow));

const LOADING = /Loading this screen…/;
const FAILED = "Money figures could not be loaded. Try again.";

async function open(moneyChoice, options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "WhatSells", moneyChoice && { moneyChoice });
  assert.equal(app.route, "WhatSells");
}

for (const width of [340, 800, 1280]) {
  test(`both cards, ${width}px, Today against yesterday to the same second: worked out by hand`, async () => {
    await shop();
    await open(undefined, { width });
    assert.deepEqual(shows(), TODAY);
    const main = [...walk(app.view.tree)].find((node) => node.type === "main");
    assert.deepEqual([...walk(main)].filter((node) => node.type === "h2").map(clean), ["Against the period before", "How sales were paid", "Best sellers", "Not sold in 30 days", "Busiest days and hours"]);
    assert.doesNotMatch(app.text(), LOADING);
  });
}

test("the bars: each pair against the larger of the two, the mix against its biggest row", async () => {
  await shop();
  await open();
  assert.deepEqual(bars(card("before")), [[15_000, 0], [8_000, 7_000], [12_000, 0], [8_000, 4_000]]);
  assert.deepEqual(bars(card("paid")), [[10_000, 0], [2_000, 8_000], [3_000, 7_000]]);
  for (const bar of marked("data-bar")) assert.equal(bar.props["aria-hidden"], "true");
});

test("no arrow, no percentage, no word for more or less, no profit", async () => {
  await shop();
  await open();
  for (const name of ["before", "paid"]) {
    assert.doesNotMatch(clean(card(name)), /[%↑↓▲▼+−-]|\b(more|less|same|up|down|higher|lower|profit)\b/i);
    assert.deepEqual([...walk(card(name))].filter((node) => ["svg", "img"].includes(node.type)), [], "no icon");
  }
});

test("another period: the cards follow it, also one with nothing before; the stock is not read again", async () => {
  await shop();
  const transaction = m.db.transaction;
  let stockReads = 0;
  m.db.transaction = (...args) => { stockReads += 1; return transaction(...args); };
  try {
    await open();
    assert.ok(stockReads > 0);
    const before = stockReads;
    await app.tap("This month");
    assert.deepEqual(shows(), {
      // 100.00 + 50.00 + 80.00 + 500.00; November only up to the 19th at this time.
      sales: [["1 Dec – 19 Dec", "₵730.00"], ["1 Nov – 19 Nov", "₵40.00"]],
      moneyIn: [["1 Dec – 19 Dec", "₵700.00"], ["1 Nov – 19 Nov", "₵40.00"]],
      paid: [["Cash", "₵680.00"], ["MoMo", "₵20.00"], ["Owe", "₵30.00"]],
      total: "Total ₵730.00"
    });
    await app.tap("Other dates");
    await app.tap("Last month");
    assert.deepEqual(shows(), {
      sales: [["1 Nov – 30 Nov", "₵940.00"], ["1 Oct – 31 Oct", ZERO]],
      moneyIn: [["1 Nov – 30 Nov", "₵940.00"], ["1 Oct – 31 Oct", ZERO]],
      paid: [["Cash", "₵930.00"], ["MoMo", "₵10.00"]],
      total: "Total ₵940.00"
    });
    assert.deepEqual(bars(card("before")), [[94_000, 0], [94_000], [94_000, 0], [94_000]], "nothing drawn for zero");
    await app.tap("Today");
    assert.deepEqual(shows(), TODAY);
    assert.equal(stockReads, before, "Not sold in 30 days keeps what it has");
  } finally {
    m.db.transaction = transaction;
  }
});

test("picked dates: the same number of days just before; another year is written out", async () => {
  await shop();
  await open({ kind: "custom", custom: { from: "2026-11-19", to: "2026-12-18" } });
  assert.deepEqual(figure("sales"), [["19 Nov – 18 Dec", "₵1,520.00"], ["20 Oct – 18 Nov", ZERO]]);
  close();
  await open({ kind: "custom", custom: { from: "2026-01-01", to: "2026-01-02" } });
  assert.deepEqual(figure("sales").map(([days]) => days), ["1 Jan – 2 Jan", "30 Dec 2025 – 31 Dec 2025"]);
});

test("nothing on either side: every amount is zero, Cash and MoMo stay, no Owe", async () => {
  await open();
  assert.deepEqual(shows(), {
    sales: [["19 Dec", ZERO], ["18 Dec", ZERO]], moneyIn: [["19 Dec", ZERO], ["18 Dec", ZERO]],
    paid: [["Cash", ZERO], ["MoMo", ZERO]], total: `Total ${ZERO}`
  });
});

test("Hide amounts: dots for every amount, no bar, and it says so; dates and names stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  const dots = (rows) => rows.map(([name]) => [name, "₵ ••••"]);
  assert.deepEqual(shows(), { sales: dots(TODAY.sales), moneyIn: dots(TODAY.moneyIn), paid: dots(TODAY.paid), total: "Total ₵ ••••" });
  assert.deepEqual(marked("data-bar"), []);
  for (const name of ["before", "paid"]) assert.match(clean(card(name)), /Amounts are hidden/);
  assert.doesNotMatch(app.text(), /₵\d/);
});

test("sales that do not add up: each card says how many it left out, the period before included", async () => {
  await shop();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const bad = (time) => m.db.transactions.add({ ...sale({ amountPesewas: 900, cashReceivedPesewas: 100, createdAt: at(time) }), shopId });
    await bad("2026-12-18T09:00:00");
    await open();
    const notes = () => ["before", "paid"].map((name) => marked("data-uncounted", card(name)).map(clean));
    const ONE = "1 sale is not counted because its amounts do not match.";
    assert.deepEqual(notes(), [[ONE], []]);
    assert.deepEqual(shows(), TODAY);
    close();
    await bad("2026-12-19T09:30:00");
    await open();
    assert.deepEqual(notes(), [["2 sales are not counted because their amounts do not match."], [ONE]]);
    assert.deepEqual(shows(), TODAY);
  } finally {
    console.warn = warn;
  }
});

test("a Collect that does not add up: only Against the period before says so, the period before included; a clean period says nothing", async () => {
  await shop();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const notes = () => ["before", "paid"].map((name) => marked("data-uncounted", card(name)).map(clean));
    const bad = (time, more = {}) => m.db.transactions.add({
      ...sale({ amountPesewas: 900, createdAt: at(time) }), type: "income", collectionType: "debt_collection", amountPesewas: -900, shopId, ...more
    });
    // Spending that does not add up is in neither figure of the card.
    await bad("2026-12-19T09:10:00", { type: "expense", category: "transport" });
    await open();
    assert.deepEqual(notes(), [[], []]);
    close();
    await bad("2026-12-19T09:20:00");
    await open();
    const ONE = "1 record is not counted because its amounts do not match.";
    assert.deepEqual(notes(), [[ONE], []]);
    assert.deepEqual(shows(), TODAY);
    close();
    await bad("2026-12-18T09:20:00");
    await m.db.transactions.add({ ...sale({ amountPesewas: 900, cashReceivedPesewas: 100, createdAt: at("2026-12-19T09:30:00") }), shopId });
    await open();
    const SALE = "1 sale is not counted because its amounts do not match.";
    assert.deepEqual(notes(), [[SALE, "2 records are not counted because their amounts do not match."], [SALE]]);
  } finally {
    console.warn = warn;
  }
});

// Holds or breaks one read: the stock, the sales of the period before, or the sales of the one shown.
function withRead(name, change) {
  const transaction = m.db.transaction;
  const where = m.db.transactions.where;
  const today = at("2026-12-19T00:00:00");
  if (name === "stock") m.db.transaction = (...args) => change(() => transaction(...args));
  else {
    m.db.transactions.where = (index) => {
      const clause = where.call(m.db.transactions, index);
      if (index !== "createdAt") return clause;
      return {
        between: (start, ...rest) => {
          const read = () => clause.between(start, ...rest).toArray();
          return { toArray: () => ((start < today) === (name === "before") ? change(read) : read()) };
        }
      };
    };
  }
  return () => {
    m.db.transaction = transaction;
    m.db.transactions.where = where;
  };
}
const parts = () => ({ before: card("before"), paid: card("paid"), best: list("best"), slow: list("slow") });
const which = (test) => Object.entries(parts()).filter(([, node]) => test(clean(node))).map(([name]) => name);

for (const [name, waiting] of [["stock", ["slow"]], ["before", ["before"]], ["shown", ["before", "paid", "best"]]]) {
  test(`loading, the ${name} read is slow: only ${waiting.join(", ")} wait`, async () => {
    await shop();
    app = await openAs(m, shopId, "owner");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const restore = withRead(name, (read) => held.then(read));
    try {
      await goTo(app, "WhatSells");
      assert.deepEqual(which((text) => LOADING.test(text)), waiting);
      release();
      await app.settle();
      assert.deepEqual(which((text) => LOADING.test(text)), []);
      assert.deepEqual(shows(), TODAY);
    } finally {
      release();
      restore();
    }
  });

  test(`the ${name} read fails: only ${waiting.join(", ")} say so, the cards in their own words`, async () => {
    await shop();
    app = await openAs(m, shopId, "owner");
    const restore = withRead(name, () => Promise.reject(new Error("test: the read failed")));
    try {
      await goTo(app, "WhatSells");
      assert.deepEqual(which((text) => text.includes("could not be loaded")), waiting);
      assert.deepEqual(which((text) => text.endsWith(FAILED)), waiting.filter((part) => part === "before" || part === "paid"));
    } finally {
      restore();
    }
  });
}

test("a salesperson and a plan without view_reports never see the cards", async () => {
  await shop();
  for (const without of [null, "view_reports"]) {
    app = await openAs(m, shopId, without ? "owner" : "salesperson");
    if (without) {
      await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => name !== without), limits: {}, planId: "test" }, { replace: true });
      await app.settle();
    }
    await goTo(app, "WhatSells");
    app.expectAtStart();
    assert.deepEqual(marked("data-money-card"), []);
    assert.doesNotMatch(app.text(), /Against the period before|How sales were paid/);
    close();
  }
});
