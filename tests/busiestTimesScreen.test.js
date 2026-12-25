import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";
import { sale } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The card Busiest days and hours of What sells (rules_global.busiest_times) on the real PosApp. The clock stands
// at Saturday 19 December 2026: the window is Monday 19 October to Sunday 13 December. The counting itself:
// tests/busiestTimes.test.js. That the screen closes for another seller: tests/moreDetails.test.js.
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
// By hand, 50 sales in the 4 weeks since the first: 1 on Monday 16 November at 08:30, 19 on Friday 11 December at
// 09:15, 30 on Saturday 12 December at 17:45.
const shop = (saturdays = 30) => m.db.transactions.bulkAdd([
  ["2026-11-16T08:30:00", 1], ["2026-12-11T09:15:00", 19], ["2026-12-12T17:45:00", saturdays]
].flatMap(([time, count]) => Array.from({ length: count }, () => ({ ...sale({ amountPesewas: 700, createdAt: at(time) }), shopId }))));
const DAYS = [["Mon", "1 sale"], ["Tue", "0 sales"], ["Wed", "0 sales"], ["Thu", "0 sales"], ["Fri", "19 sales"], ["Sat", "30 sales"], ["Sun", "0 sales"]];
const HOURS = Array.from({ length: 24 }, (_, hour) => [`${String(hour).padStart(2, "0")}:00`, { 8: "1 sale", 9: "19 sales", 17: "30 sales" }[hour] ?? "0 sales"]);

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-busiest")[0];
const chart = (name) => marked("data-busiest-chart", card()).find((node) => node.props["data-busiest-chart"] === name);
// The strips of Show as a list, or the list for screen readers under a chart.
const rows = (name) => marked("data-day-row", chart(name)).map((row) => (row.type === "tr"
  ? [...marked("data-row-name", row), ...marked("data-row-fact", row)]
  : [...walk(row)].filter((part) => part.type === "span" || part.type === "strong")).map(clean));
const readout = (name) => clean(marked("data-day-readout", chart(name))[0]);
const press = async (node, handler = "onClick", event) => {
  node.props[handler](event);
  await app.settle();
};
const toggle = (name) => marked("data-list-toggle", chart(name))[0];
const ids = () => Object.fromEntries(marked("id", card()).map((node) => [node.props.id, clean(node)]));

const LOADING = /Loading this screen…/;
const FAILED = "Could not load your busiest times. Try again.";
const NOT_ENOUGH = "Busiest days and hours Not enough sales yet to show your busiest times.";
const spaced = (node) => [...walk(node)].filter((part) => ["h2", "h3", "p"].includes(part.type)).map(clean).join(" ");

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "WhatSells");
  assert.equal(app.route, "WhatSells");
}

for (const width of [340, 800, 1280]) {
  test(`both charts, ${width}px: counted by hand, in words and in bars`, async () => {
    await shop();
    await open({ width });
    assert.equal(spaced(card()), "Busiest days and hours Based on the last 4 whole weeks. Sales by day of the week Tap a bar to see a day Sales by hour Tap a bar to see an hour");
    assert.deepEqual([rows("days"), rows("hours")], [DAYS, HOURS], "what screen readers get");
    assert.deepEqual(marked("data-day-labels", chart("days")).flatMap((node) => node.props.children.map(clean)), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    assert.deepEqual(marked("data-day-label", chart("hours")).map(clean), ["00", "12", "23"]);
    for (const [name, columns, bars] of [["days", 7, [1, 19, 30]], ["hours", 24, [1, 19, 30]]]) {
      assert.equal(marked("data-day", chart(name)).length, columns);
      const drawn = marked("data-bar", chart(name)).filter((bar) => bar.props["data-empty-day"] === undefined);
      assert.deepEqual(drawn.map((bar) => bar.props.style.flexGrow), bars);
      assert.equal(marked("data-empty-day", chart(name)).length, columns - 3, "a grey line for zero");
    }
    // The last card of the screen.
    const main = [...walk(app.view.tree)].find((node) => node.type === "main");
    assert.equal([...walk(main)].filter((node) => node.type === "h2").map(clean).at(-1), "Busiest days and hours");
  });
}

test("a tap or the arrow keys read one column of one chart; each chart has the name of its heading", async () => {
  await shop();
  await open();
  await press(marked("data-day", chart("hours"))[17]);
  assert.deepEqual([readout("days"), readout("hours")], ["Tap a bar to see a day", "17:00, 30 sales"]);
  const keys = (name, key) => press(marked("data-chart", chart(name))[0], "onKeyDown", { key, preventDefault() {} });
  await keys("days", "ArrowRight");
  assert.deepEqual([readout("days"), readout("hours")], ["Mon, 1 sale", "17:00, 30 sales"]);
  await keys("days", "ArrowLeft");
  assert.equal(readout("days"), "Mon, 1 sale", "stays on the first");
  await keys("hours", "Home");
  assert.equal(readout("hours"), "00:00, 0 sales");
  assert.deepEqual(["days", "hours"].map((name) => marked("data-chart", chart(name))[0].props["aria-label"]), ["Sales by day of the week", "Sales by hour"]);
});

test("Show as a list: each chart on its own, its button told apart by its heading", async () => {
  await shop();
  await open();
  assert.deepEqual(["days", "hours"].map((name) => ids()[toggle(name).props["aria-describedby"]]), ["Sales by day of the week", "Sales by hour"]);
  await press(toggle("days"));
  assert.deepEqual([clean(toggle("days")), clean(toggle("hours"))], ["Show as a chart", "Show as a list"]);
  assert.deepEqual([marked("data-chart", chart("days")).length, marked("data-chart", chart("hours")).length], [0, 1]);
  // rules_global.list_limit: the list shows 5 rows, Show more adds the next 5 (busiest days and hours).
  assert.deepEqual(rows("days"), DAYS.slice(0, 5), "five rows at first");
  await press(marked("data-show-more", chart("days"))[0]);
  assert.deepEqual(rows("days"), DAYS);
  await press(toggle("hours"));
  assert.deepEqual(rows("hours"), HOURS.slice(0, 5), "five rows at first");
  for (let shown = 5; shown < HOURS.length; shown += 5) await press(marked("data-show-more", chart("hours"))[0]);
  assert.deepEqual(rows("hours"), HOURS);
  assert.equal(marked("data-chart", card()).length, 0);
  await press(toggle("days"));
  assert.equal(marked("data-chart", chart("days")).length, 1);
});

test("below the minimum: one line and no chart, with 49 sales, with many in 3 weeks and in a new shop", async () => {
  await open();
  assert.equal(spaced(card()), NOT_ENOUGH, "no sale yet");
  close();
  await shop(29);
  await open();
  assert.equal(spaced(card()), NOT_ENOUGH, "49 sales");
  assert.deepEqual([marked("data-chart", card()).length, marked("data-day-row", card()).length, marked("data-list-toggle", card()).length], [0, 0, 0]);
  close();
  await m.db.transactions.where("createdAt").below(at("2026-11-23T00:00:00")).delete();
  await m.db.transactions.bulkAdd(Array.from({ length: 60 }, () => ({ ...sale({ createdAt: at("2026-11-24T10:00:00") }), shopId })));
  await open();
  assert.equal(spaced(card()), NOT_ENOUGH, "3 weeks or less");
});

test("Hide amounts: the charts and lists stay, and there is no amount in the card to hide", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.match(app.text(), /Amounts are hidden/);
  assert.equal(marked("data-chart", card()).length, 2);
  assert.deepEqual([rows("days"), rows("hours")], [DAYS, HOURS]);
  assert.doesNotMatch(clean(card()), /Amounts are hidden|₵/);
});

// Counts, holds or breaks the read of the 8 weeks, which is the only one that starts on 19 October; or, with
// others, every other read of sales.
function withRead(change, { others = false } = {}) {
  const where = m.db.transactions.where;
  m.db.transactions.where = (index) => {
    const clause = where.call(m.db.transactions, index);
    if (index !== "createdAt") return clause;
    return {
      below: (...args) => clause.below(...args),
      between: (start, ...rest) => {
        const read = () => clause.between(start, ...rest).toArray();
        return { toArray: () => ((start === at("2026-10-19T00:00:00")) !== others ? change(read) : read()) };
      }
    };
  };
  return () => { m.db.transactions.where = where; };
}
const everyCard = () => [...marked("data-money-card"), ...marked("data-what-sells-list"), card()];
const which = (test) => everyCard().filter((node) => test(clean(node)))
  .map((node) => node.props["data-money-card"] ?? node.props["data-what-sells-list"] ?? "busiest");

test("another period does not read it again, and what was picked stays", async () => {
  await shop();
  let reads = 0;
  const restore = withRead((read) => { reads += 1; return read(); });
  try {
    await open();
    assert.equal(reads, 1);
    await press(marked("data-day", chart("days"))[5]);
    await app.tap("This month");
    await app.tap("This week");
    assert.equal(reads, 1);
    assert.equal(readout("days"), "Sat, 30 sales");
    assert.deepEqual(rows("hours"), HOURS);
  } finally {
    restore();
  }
});

for (const [others, waiting] of [[false, ["busiest"]], [true, ["before", "paid", "best"]]]) {
  test(`loading: ${others ? "the other sales are slow, this card is there" : "this card is slow, the others are there"}`, async () => {
    await shop();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const restore = withRead((read) => held.then(read), { others });
    try {
      await open();
      assert.deepEqual(which((text) => LOADING.test(text)), waiting);
      assert.equal(marked("data-chart").length, others ? 2 : 0);
      release();
      await app.settle();
      assert.deepEqual(which((text) => LOADING.test(text)), []);
      assert.deepEqual(rows("days"), DAYS);
    } finally {
      release();
      restore();
    }
  });
}

test("a read that fails: only this card says so, in its own words", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  const restore = withRead(() => Promise.reject(new Error("test: the read failed")));
  try {
    await goTo(app, "WhatSells");
    assert.equal(spaced(card()), `Busiest days and hours ${FAILED}`);
    assert.deepEqual(which((text) => /could not (be )?load/i.test(text)), ["busiest"]);
  } finally {
    restore();
  }
});

test("a salesperson and a plan without view_reports never see the card", async () => {
  await shop();
  for (const without of [null, "view_reports"]) {
    app = await openAs(m, shopId, without ? "owner" : "salesperson");
    if (without) {
      await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => name !== without), limits: {}, planId: "test" }, { replace: true });
      await app.settle();
    }
    await goTo(app, "WhatSells");
    app.expectAtStart();
    assert.equal(card(), undefined);
    assert.doesNotMatch(app.text(), /Busiest days/);
    close();
  }
});
