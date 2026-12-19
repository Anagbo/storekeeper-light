import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { sale } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The card Money spent against the period before (rules_global.group_c point 2) on the real PosApp. The clock
// stands at Saturday 19 December 2026, 10:15:30. The gates of the screen are in moreDetails, ownerKeptSellerList
// and ownerLockApp.
const NOW = "2026-12-19T10:15:30";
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
const spent = (time, amountPesewas, category) => m.db.transactions.add({
  ...sale({ type: "expense", category, amountPesewas, createdAt: at(time) }), shopId
});

// By hand. Today: rent 200.00, transport 5.00. Yesterday, up to this second: transport 80.00, utilities 30.00;
// half a minute later rent 999.00, which is not counted.
async function shop() {
  await spent("2026-12-19T09:00:00", 20_000, "rent");
  await spent("2026-12-19T10:00:00", 500, "transport");
  await spent("2026-12-18T09:00:00", 8_000, "transport");
  await spent("2026-12-18T10:15:30", 3_000, "utilities");
  await spent("2026-12-18T10:16:00", 99_900, "rent");
}
const TODAY = [
  ["Rent", [["19 Dec", "₵200.00"], ["18 Dec", "₵0.00"]]],
  ["Transport", [["19 Dec", "₵5.00"], ["18 Dec", "₵80.00"]]],
  ["Utilities", [["19 Dec", "₵0.00"], ["18 Dec", "₵30.00"]]],
  ["Total", [["19 Dec", "₵205.00"], ["18 Dec", "₵110.00"]]]
];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-money-card").find((node) => node.props["data-money-card"] === "spending");
const lines = (tree) => marked("data-money-line", tree).map((line) => [
  clean([...walk(line)].filter((node) => node.type === "span")[1]), clean([...walk(line)].find((node) => node.type === "strong"))
]);
const shows = () => marked("data-money-row", card()).map((row) => [clean([...walk(row)].find((node) => node.type === "h3")), lines(row)]);
const bars = () => marked("data-bar", card()).map((bar) => [...walk(bar)].filter((node) => node.type === "span" && node.props.style).map((node) => node.props.style.flexGrow));

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "CustomersAndSellers");
  assert.equal(app.route, "CustomersAndSellers");
}

for (const width of [340, 1280]) {
  test(`${width}px, Today against yesterday to the same second: worked out by hand`, async () => {
    await shop();
    await open({ width });
    assert.equal(clean([...walk(card())].find((node) => node.type === "h2")), "Money spent against the period before");
    assert.deepEqual(shows(), TODAY);
    // Each pair against the larger of its two; nothing coloured for zero; no bar under Total.
    assert.deepEqual(bars(), [[20_000, 0], [20_000], [500, 7_500], [8_000, 0], [3_000], [3_000, 0]]);
    for (const bar of marked("data-bar", card())) assert.equal(bar.props["aria-hidden"], "true");
    assert.doesNotMatch(clean(card()), /[%↑↓▲▼+−]|\b(more|less|same|up|down|higher|lower)\b/i);
    assert.doesNotMatch(app.text(), /Loading this screen…/);
  });
}

test("another period: the card follows it, and the same dates come back", async () => {
  await shop();
  await spent("2026-11-19T10:00:00", 700, "stock");
  await open();
  await app.tap("This month");
  assert.deepEqual(shows(), [
    // 200.00 + 999.00 rent, 80.00 + 5.00 transport, 30.00 utilities.
    ["Rent", [["1 Dec – 19 Dec", "₵1,199.00"], ["1 Nov – 19 Nov", "₵0.00"]]],
    ["Transport", [["1 Dec – 19 Dec", "₵85.00"], ["1 Nov – 19 Nov", "₵0.00"]]],
    ["Utilities", [["1 Dec – 19 Dec", "₵30.00"], ["1 Nov – 19 Nov", "₵0.00"]]],
    ["Stock", [["1 Dec – 19 Dec", "₵0.00"], ["1 Nov – 19 Nov", "₵7.00"]]],
    ["Total", [["1 Dec – 19 Dec", "₵1,314.00"], ["1 Nov – 19 Nov", "₵7.00"]]]
  ]);
});

test("nothing spent on either side: one line, no Total", async () => {
  await open();
  assert.match(clean(card()), /No money spent in this period\./);
  assert.deepEqual(marked("data-money-row", card()), []);
});

test("Hide amounts: dots for every amount, no bar, and it says so; categories and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.deepEqual(shows(), TODAY.map(([name, rows]) => [name, rows.map(([days]) => [days, "₵ ••••"])]));
  assert.deepEqual(marked("data-bar"), []);
  assert.match(clean(card()), /Amounts are hidden/);
  assert.doesNotMatch(app.text(), /₵\d/);
  for (const node of walk(app.view.tree)) assert.doesNotMatch(String(node.props?.["aria-label"] ?? ""), /\d/);
});

test("a spending that does not add up is left out, and the card says so", async () => {
  await shop();
  const warn = console.warn;
  console.warn = () => {};
  try {
    await spent("2026-12-19T09:30:00", -900, "rent");
    await open();
    assert.deepEqual(marked("data-uncounted", card()).map(clean), ["1 record is not counted because its amounts do not match."]);
    assert.deepEqual(shows(), TODAY);
  } finally {
    console.warn = warn;
  }
});

// Holds or breaks one of the two reads: the records of the period before, or of the one shown.
function withRead(name, change) {
  const where = m.db.transactions.where;
  const today = at("2026-12-19T00:00:00");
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
  return () => { m.db.transactions.where = where; };
}

for (const name of ["shown", "before"]) {
  test(`the ${name} read is slow, then fails: the card is loading, then says so`, async () => {
    await shop();
    app = await openAs(m, shopId, "owner");
    let fail;
    const held = new Promise((resolve, reject) => { fail = reject; });
    const restore = withRead(name, () => held);
    const error = console.error;
    try {
      await goTo(app, "CustomersAndSellers");
      assert.match(clean(card()), /Loading this screen…/);
      console.error = () => {};
      fail(new Error("test: the read failed"));
      await app.settle();
      assert.match(clean(card()), /Could not load this\. Try again\./);
    } finally {
      console.error = error;
      restore();
    }
  });
}
