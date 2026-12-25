import assert from "node:assert/strict";
import { test } from "node:test";
import { formatGhs } from "../src/lib/money.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { salesByDay } from "../src/pos/myMoneyBreakdowns.js";
import { formatWeekdayDayMonth, formatWeekdayShort } from "../src/lib/formatDate.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// M2b item 2, wiring 33 SOLD EACH DAY: the chart card, its list, its keyboard and Hide amounts.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday
const TODAY = "2026-11-18";

const daily = (kind, amounts = {}, custom) => {
  const days = salesByDay([], buildMyMoneyPeriod(kind, NOW, custom)).map((day) => ({ ...day, pesewas: amounts[day.day] ?? 0 }));
  return { days, total: days.reduce((sum, day) => sum + day.pesewas, 0), matches: true };
};
const WEEK = { "2026-11-16": 3000, "2026-11-17": 148000, "2026-11-18": 1500 };

async function show(props) {
  const { SoldEachDay } = await loadJsx("src/pos/MyMoneyBreakdowns.jsx");
  return render({ type: SoldEachDay, props: { hidden: false, ...props } });
}
const find = (view, attribute) => [...walk(view.tree)].filter((node) => node.props?.[attribute] !== undefined);
const one = (view, attribute) => find(view, attribute)[0];
const readout = (view) => textOf(one(view, "data-day-readout"));
const columns = (view) => find(view, "data-day");
const toggle = (view) => one(view, "data-list-toggle");

test("Sold each day, week: 7 columns with the day names, single colour, 4px rounded top, an empty day is a 2px grey line", async () => {
  const view = await show({ daily: daily("week", WEEK) });
  assert.match(textOf(view.tree), /Sold each day/);
  assert.match(textOf(view.tree), /Money in plus given on credit/);
  assert.equal(one(view, "data-chart").props["data-columns"], "week");
  assert.equal(columns(view).length, 7);
  assert.deepEqual(find(view, "data-day-labels").flatMap((node) => node.props.children.map(textOf)), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  for (const column of columns(view)) {
    assert.match(column.props.className, /\bh-full\b/, "the hit area is the full chart height");
    assert.match(column.props.className, /\bflex-1\b/);
    assert.equal(column.props["aria-hidden"], "true");
  }
  const bars = find(view, "data-bar").filter((bar) => bar.props["data-empty-day"] === undefined);
  assert.equal(bars.length, 3);
  for (const bar of bars) {
    assert.match(bar.props.className, /(^|\s)bg-chart-main(\s|$)/);
    assert.match(bar.props.className, /rounded-t-\[4px\]/);
  }
  // Scaled to the biggest day by flex shares of whole pesewas: the bar and the space above it.
  assert.deepEqual(bars.map((bar) => bar.props.style.flexGrow), [3000, 148000, 1500]);
  const spaces = [...walk(one(view, "data-chart"))].filter((node) => node.props?.style?.flexGrow !== undefined && node.props["data-bar"] === undefined).map((space) => space.props.style.flexGrow);
  assert.deepEqual(spaces, [145000, 0, 146500]);
  for (const bar of bars) assert.match(bar.props.className, /\bmin-h-1\b/, "a day with sales is at least 4px");
  const empty = find(view, "data-empty-day");
  assert.equal(empty.length, 4, "never a gap");
  for (const line of empty) assert.match(line.props.className, /h-\[2px\]/);
});

const dimmed = (view) => find(view, "data-bar").filter((bar) => bar.props["data-empty-day"] === undefined).map((bar) => /opacity-40/.test(bar.props.className));

test("Sold each day: no bar is dim by default; a tap picks the day and dims the others; a second tap clears it", async () => {
  const view = await show({ daily: daily("week", WEEK) });
  const unpicked = () => {
    assert.equal(readout(view), "Tap a bar to see a day");
    assert.deepEqual(dimmed(view), [false, false, false]);
  };
  const tap = (index) => { columns(view)[index].props.onClick(); view.rerender(); };
  unpicked();
  tap(1);
  assert.equal(readout(view), `Tue 17 Nov, ${formatGhs(148000)}`);
  assert.deepEqual(dimmed(view), [true, false, true]);
  tap(1);
  unpicked();
});

test("Sold each day, keyboard: arrows pick from an end when nothing is picked; Enter and Space clear the pick", async () => {
  const view = await show({ daily: daily("week", WEEK) });
  const press = (key) => { let prevented = false; one(view, "data-chart").props.onKeyDown({ key, preventDefault: () => { prevented = true; } }); view.rerender(); return prevented; };
  assert.equal(press("Enter"), false, "nothing to clear");
  press("ArrowLeft");
  assert.match(readout(view), /^Sun 22 Nov/);
  for (const key of ["Enter", " "]) {
    assert.equal(press(key), true);
    assert.equal(readout(view), "Tap a bar to see a day");
    assert.deepEqual(dimmed(view), [false, false, false]);
    press("ArrowRight");
    assert.match(readout(view), /^Mon 16 Nov/);
  }
});

test("Sold each day: a tap on the first and on the last column picks that day; arrow keys, Home and End move the day", async () => {
  const view = await show({ daily: daily("month", { "2026-11-01": 400, "2026-11-30": 900 }) });
  columns(view)[0].props.onClick();
  view.rerender();
  assert.equal(readout(view), `Sun 1 Nov, ${formatGhs(400)}`);
  columns(view).at(-1).props.onClick();
  view.rerender();
  assert.equal(readout(view), `Mon 30 Nov, ${formatGhs(900)}`);
  const chart = () => one(view, "data-chart");
  const press = (key) => { let prevented = false; chart().props.onKeyDown({ key, preventDefault: () => { prevented = true; } }); view.rerender(); return prevented; };
  assert.equal(press("ArrowRight"), true);
  assert.equal(readout(view), `Mon 30 Nov, ${formatGhs(900)}`, "stays on the last day");
  press("ArrowLeft");
  assert.equal(readout(view), `Sun 29 Nov, ${formatGhs(0)}`);
  press("Home");
  assert.equal(readout(view), `Sun 1 Nov, ${formatGhs(400)}`);
  press("End");
  assert.match(readout(view), /^Mon 30 Nov/);
  assert.equal(press("a"), false, "other keys are left alone");
  assert.equal(chart().props.tabIndex, 0, "the chart takes keyboard focus");
});

test("Sold each day, month: thin columns with a 2px gap and only the day numbers 1, 15 and the last", async () => {
  const view = await show({ daily: daily("lastMonth", { "2026-10-31": 100 }) });
  assert.equal(one(view, "data-chart").props["data-columns"], "thin");
  assert.equal(columns(view).length, 31);
  for (const column of columns(view)) assert.match(column.props.className, /\bpx-px\b/, "1px each side: a 2px gap");
  assert.deepEqual(find(view, "data-day-label").map(textOf), ["1", "15", "31"]);
});

test("Sold each day: not drawn for Today, Yesterday and ranges over 31 days; only the link, which shows the rows", async () => {
  for (const [kind, custom, length] of [["day", undefined, 1], ["yesterday", undefined, 1], ["custom", { from: "2026-10-01", to: "2026-11-01" }, 32]]) {
    const view = await show({ daily: daily(kind, { [TODAY]: 700 }, custom) });
    assert.equal(find(view, "data-chart").length, 0, `${kind}: no chart`);
    assert.equal(find(view, "data-day-row").length, 0);
    assert.equal(textOf(toggle(view)), "Show as a list");
    assert.equal(toggle(view).props["aria-expanded"], false);
    toggle(view).props.onClick();
    view.rerender();
    assert.equal(find(view, "data-day-row").length, Math.min(length, 5), `${kind}: one row per day, five first (rules_global.list_limit)`);
    assert.equal(textOf(toggle(view)), "Hide the list");
  }
});

test("Sold each day: Show as a list (48px) swaps the chart for plain rows of 48px; the chart is described by the same rows", async () => {
  const view = await show({ daily: daily("week", WEEK) });
  const chart = one(view, "data-chart");
  const srList = one(view, "data-day-list");
  assert.equal(chart.props.role, "group");
  assert.equal(chart.props["aria-describedby"], srList.props.id, "described by the list");
  assert.match(srList.props.className, /\bsr-only\b/, "what screen readers get");
  const button = find(view, "data-list-toggle").find((node) => node.type === "button");
  assert.match(button.props.className, /\bh-12\b/, "48px high");
  assert.match(button.props.className, /\btext-left\b/);
  assert.match(button.props.className, /\bself-start\b/, "not stretched");
  assert.doesNotMatch(button.props.className, /\bborder|underline/, "a text row: no outline, no link underline");
  toggle(view).props.onClick();
  view.rerender();
  assert.equal(find(view, "data-chart").length, 0);
  assert.equal(find(view, "data-day-row").length, 5);
  find(view, "data-show-more").find((node) => node.type === "button").props.onClick();
  view.rerender();
  const rows = find(view, "data-day-row");
  assert.equal(rows.length, 7);
  for (const row of rows) assert.deepEqual([row.type, row.props["data-strip"], /\bh-11\b/.test(row.props.className)], ["tr", "read", true], "a strip of 44px (rules_global.strips)");
  assert.equal(textOf(rows[1]), `${formatWeekdayDayMonth("2026-11-17")}${formatGhs(148000)}`);
  assert.equal(textOf(toggle(view)), "Show as a chart");
});

test("Sold each day with Hide amounts: no chart, no list, the grey line Amounts are hidden, no amount anywhere", async () => {
  const view = await show({ daily: daily("week", WEEK), hidden: true });
  assert.equal(find(view, "data-chart").length, 0);
  assert.equal(find(view, "data-day-list").length, 0);
  assert.equal(find(view, "data-list-toggle").length, 0);
  assert.equal(textOf(one(view, "data-amounts-hidden")), "Amounts are hidden");
  assert.doesNotMatch(textOf(view.tree), /[0-9]/);
  for (const node of walk(view.tree)) assert.doesNotMatch(String(node.props?.["aria-label"] ?? ""), /[0-9]/);
});

test("the day formatters: Wed 11 Nov and Wed; anything else gives an empty text", () => {
  assert.equal(formatWeekdayDayMonth("2026-11-11"), "Wed 11 Nov");
  assert.equal(formatWeekdayShort("2026-11-16"), "Mon");
  assert.equal(formatWeekdayDayMonth("2026-02-30"), "");
  assert.equal(formatWeekdayShort("11/11/2026"), "");
});
