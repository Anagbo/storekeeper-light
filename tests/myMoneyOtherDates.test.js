import assert from "node:assert/strict";
import { after, test } from "node:test";
import { formatDayMonthRange } from "../src/lib/formatDate.js";
import { buildMyMoneyPeriod, localDayKey } from "../src/pos/myMoneyPeriod.js";
import { findButton, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// M2a item 2, wiring 33 CUSTOM DATE RANGE: the quiet Other dates row, the sheet (Yesterday, Last week,
// Last month, Pick dates), From and To as the phone's own date picker (max today, From <= To, 366 days at
// most), the chip with X, headers that follow the range and no four-week average for a range.

after(() => setLiveQuery(null));

function screenReport(extra = {}) {
  return {
    summary: {
      moneyIn: 6000, cashIn: 3500, momoIn: 2500, collectedIn: 0, givenOnCredit: 0, corrected: 0,
      moneySpent: 1800, spentStock: 0, spentOther: 1800, spentCash: 1000, spentMomo: 800, spentUnrecorded: 0,
      cashShouldHave: 2500, momoShouldHave: 1700, moneyLeft: 4200, sales: 5000, stockBought: 0, otherCosts: 1800, profit: 3200
    },
    uncounted: { sales: 0, other: 0 }, hideAmounts: false, showProfit: true, averageProfitPesewas: 1000, debtPesewas: 9300, supplierBalancePesewas: 28000,
    ...extra
  };
}

async function mount(report = screenReport()) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const asked = [];
  setLiveQuery((deps) => { asked.push(deps); return report; });
  const view = render({ type: MyMoney, props: { onNavigate() {} } });
  return { view, asked };
}

const nodes = (view, test) => [...walk(view.tree)].filter(test);
const byData = (view, name) => nodes(view, (node) => node.props?.[name] !== undefined)[0];
const pressed = (view) => nodes(view, (node) => node.type === "button" && node.props["aria-pressed"] !== undefined).map((node) => node.props["aria-pressed"]);
const click = (view, node) => { node.props.onClick(); view.rerender(); };

test("the chip date format: 1 Nov – 14 Nov, the year when the years differ or are not this year, one day alone", () => {
  const now = new Date("2026-12-08T09:00:00");
  assert.equal(formatDayMonthRange("2026-11-01", "2026-11-14", now), "1 Nov – 14 Nov");
  assert.equal(formatDayMonthRange("2025-12-28", "2026-01-03", now), "28 Dec 2025 – 3 Jan 2026");
  assert.equal(formatDayMonthRange("2025-11-01", "2025-11-14", now), "1 Nov 2025 – 14 Nov 2025");
  assert.equal(formatDayMonthRange("2026-12-07", "2026-12-07", now), "7 Dec");
  assert.equal(formatDayMonthRange("2026-02-30", "2026-03-01", now), "");
});

test("Other dates: a quiet 48px row under the three buttons that opens the sheet with its four rows", async () => {
  const { view } = await mount();
  const row = byData(view, "data-other-dates");
  assert.ok(row, "the Other dates row");
  assert.equal(textOf(row), "Other dates");
  assert.match(row.props.className, /\bh-12\b/, "48px high");
  assert.doesNotMatch(row.props.className, /\bborder\b|border-\d|border-\[/, "not a button outline");
  assert.equal(byData(view, "data-other-dates-sheet"), undefined, "closed at first");
  click(view, row);
  const sheet = byData(view, "data-other-dates-sheet");
  assert.ok(sheet, "the sheet opens");
  assert.deepEqual(nodes(view, (node) => node.type === "button" && (node.props["data-quick-range"] || node.props["data-pick-dates"] !== undefined)).map(textOf),
    ["Yesterday", "Last week", "Last month", "Pick dates"]);
  assert.equal(byData(view, "data-pick-fields"), undefined, "the fields show only after Pick dates");
});

test("a quick row closes the sheet at once, no button is highlighted, the chip and the headers show the dates, X returns", async () => {
  const report = screenReport({ itemProfit: { countedLines: 1, totalLines: 1, profitPesewas: 500 } });
  const { view, asked } = await mount(report);
  click(view, findButton(view.tree, "This week"));
  assert.deepEqual(pressed(view), [false, true, false]);
  for (const [label, kind] of [["Yesterday", "yesterday"], ["Last week", "lastWeek"], ["Last month", "lastMonth"]]) {
    click(view, byData(view, "data-other-dates"));
    click(view, findButton(view.tree, label));
    assert.equal(byData(view, "data-other-dates-sheet"), undefined, `${label}: the sheet closed`);
    assert.equal(asked.at(-1)[0], kind, `${label}: the report reads that period`);
    assert.deepEqual(pressed(view), [false, false, false], `${label}: none of the three is highlighted`);
    const period = buildMyMoneyPeriod(kind, new Date());
    const dates = formatDayMonthRange(period.from, period.to, new Date());
    assert.equal(textOf(byData(view, "data-range-chip")), dates);
    const text = textOf(view.tree);
    assert.ok(text.includes(`Money left, ${dates}`), `${label}: hero header follows the range`);
    // rules_global.blended_profit build decision 2: the item card's heading no longer follows the period.
    assert.ok(text.includes("Profit from items (counted)"), `${label}: profit header`);
    assert.doesNotMatch(text, /Money left (today|this week|this month)|Profit (today|this week|this month)/, `${label}: no word today / this week / this month`);
    const x = byData(view, "data-clear-range");
    assert.match(x.props.className, /\bh-12\b/);
    assert.match(x.props.className, /\bw-12\b/);
    assert.ok(x.props["aria-label"].includes(dates), "the X names the dates it clears");
  }
  click(view, byData(view, "data-clear-range"));
  assert.deepEqual(pressed(view), [false, true, false], "X returns to This week, the button chosen before");
  assert.equal(byData(view, "data-range-chip"), undefined);
  assert.match(textOf(view.tree), /Money left this week/);
});

test("the range chip is shown as selected exactly like the selected Today button (14 Dec 2026)", async () => {
  const { view } = await mount();
  const today = nodes(view, (node) => node.type === "button" && node.props["aria-pressed"] === true)[0];
  assert.equal(textOf(today), "Today");
  const classes = (node) => new Set(node.props.className.split(/\s+/).filter(Boolean));
  const todayLook = [...classes(today)].filter((name) => /^(bg-|border|text-|rounded|font-|leading-|tracking-|min-h-|sm:h-)/.test(name));
  click(view, byData(view, "data-other-dates"));
  click(view, findButton(view.tree, "Yesterday"));
  const chip = byData(view, "data-range-chip");
  const chipClasses = classes(chip);
  for (const name of todayLook.filter((name) => name !== "sm:h-[52px]" && name !== "text-center")) assert.ok(chipClasses.has(name), `the chip has ${name} like Today`);
  assert.ok(chipClasses.has("sm:min-h-[52px]"), "52px from sm, like Today");
  assert.ok(!chipClasses.has("bg-white"), "no longer the plain outlined chip");
  const x = byData(view, "data-clear-range");
  // Point 14 (17 Dec 2026): the selected chip is mint, not dark, so the X is dark (and the chip has a tick).
  assert.match(x.props.className, /text-\[#0F172A\]/, "the X is dark on the mint chip");
  assert.doesNotMatch(x.props.className, /\btext-white\b/, "the X is not white any more");
  assert.ok([...walk(chip)].some((node) => node.props?.["data-range-tick"] !== undefined), "the chip has the tick (never colour alone)");
  assert.match(x.props.className, /\bh-12\b/);
  assert.match(x.props.className, /\bw-12\b/);
  assert.deepEqual(pressed(view), [false, false, false], "the three buttons stay unhighlighted");
});

test("any of the three buttons leaves the range for its own period", async () => {
  const { view } = await mount();
  click(view, byData(view, "data-other-dates"));
  click(view, findButton(view.tree, "Last week"));
  click(view, findButton(view.tree, "This month"));
  assert.deepEqual(pressed(view), [false, false, true]);
  assert.equal(byData(view, "data-range-chip"), undefined);
});

test("Average of last 4 weeks is hidden for a range, even a whole week", async () => {
  const { view } = await mount();
  click(view, findButton(view.tree, "This week"));
  assert.match(textOf(view.tree), /Average of last 4 weeks/);
  click(view, byData(view, "data-other-dates"));
  click(view, findButton(view.tree, "Last week"));
  assert.doesNotMatch(textOf(view.tree), /Average of last 4 weeks/);
});

test("Pick dates: date limits, a line for a wrong pick, and a full-width phone action", async () => {
  const { view, asked } = await mount();
  click(view, byData(view, "data-other-dates"));
  click(view, byData(view, "data-pick-dates"));
  const today = localDayKey(new Date());
  const field = (name) => nodes(view, (node) => node.type === "input" && node.props[name] !== undefined)[0];
  for (const name of ["data-range-from", "data-range-to"]) {
    assert.equal(field(name).props.type, "date", "the phone's own date picker");
    assert.equal(field(name).props.max, today, "never after today");
  }
  const show = byData(view, "data-show-dates");
  assert.doesNotMatch(show.props.className ?? "", /max-w-/);
  assert.notEqual(show.props.disabled, true, "the button stays enabled");

  // Empty: pressing shows the line and does not apply.
  const before = asked.length;
  click(view, byData(view, "data-show-dates"));
  assert.match(textOf(view.tree), /Choose a From date and a To date\./);
  assert.ok(byData(view, "data-other-dates-sheet"), "still open");

  // To before From.
  field("data-range-from").props.onChange({ target: { value: "2026-11-10" } });
  view.rerender();
  assert.equal(field("data-range-to").props.min, "2026-11-10", "To cannot be before From");
  field("data-range-to").props.onChange({ target: { value: "2026-11-01" } });
  view.rerender();
  assert.match(textOf(view.tree), /To cannot be before From\./);
  assert.equal(field("data-range-from").props.max, "2026-11-01", "From cannot be after To");

  // Longer than 366 days: the line shows under the fields at once, the button stays enabled.
  field("data-range-from").props.onChange({ target: { value: "2024-01-01" } });
  field("data-range-to").props.onChange({ target: { value: "2026-11-01" } });
  view.rerender();
  assert.match(textOf(view.tree), /Pick 366 days or fewer\./);
  assert.notEqual(byData(view, "data-show-dates").props.disabled, true);
  click(view, byData(view, "data-show-dates"));
  assert.ok(byData(view, "data-other-dates-sheet"), "a range that is too long is not applied");
  assert.equal(asked.slice(before).some((deps) => deps[0] === "custom"), false);

  // A good pick applies and closes.
  field("data-range-from").props.onChange({ target: { value: "2026-11-01" } });
  field("data-range-to").props.onChange({ target: { value: "2026-11-14" } });
  view.rerender();
  click(view, byData(view, "data-show-dates"));
  assert.equal(byData(view, "data-other-dates-sheet"), undefined);
  assert.equal(asked.at(-1)[0], "custom");
  assert.equal(asked.at(-1)[1], new Date("2026-11-01T00:00:00").getTime(), "from the start of From");
  assert.equal(asked.at(-1)[2], new Date("2026-11-15T00:00:00").getTime(), "to the end of To");
  const dates = formatDayMonthRange("2026-11-01", "2026-11-14", new Date());
  assert.equal(textOf(byData(view, "data-range-chip")), dates);
  assert.deepEqual(pressed(view), [false, false, false]);
});
