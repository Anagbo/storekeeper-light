import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { loadAllUnpaidDebts, owedCounts } from "../src/pos/owed.js";
import { localDateString } from "../src/utils/installments.js";
import { debt, person } from "./helpers/builders.js";
import { findButton, flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// The counts on the Owed chips and in the line under the title come from ALL the open debts, never from the rows
// that show (owner 25 Dec 2026). In Edge: tests/owedCountsEdge.test.js.
after(async () => { setLiveQuery(null); db.close(); await db.delete(); });
beforeEach(async () => { setLiveQuery(null); await db.debts.clear(); });

const day = (offset, from = new Date()) => {
  const date = new Date(from);
  date.setDate(date.getDate() + offset);
  return localDateString(date);
};
const TODAY = new Date(2026, 11, 25, 15, 30);
const owing = (index, days, extra = {}, from = TODAY) => debt(
  { id: `d-${String(index).padStart(2, "0")}`, amountPesewas: 100000 - index * 1000, dueDate: days === null ? "" : day(days, from), ...extra },
  person({ id: `c-${index}`, name: `Person ${String(index).padStart(2, "0")}` })
);
// 30 people, largest balance first: 13 with no hurry, then 5 due soon, then 12 late, so most late ones are past row 25.
const thirty = (from = TODAY) => Array.from({ length: 30 }, (_unused, index) => (
  owing(index, index < 13 ? (index % 2 ? 20 : null) : index < 18 ? index - 13 : 17 - index, {}, from)
));

test("no debts: every count is 0", () => {
  assert.deepEqual(owedCounts([], TODAY), { all: 0, late: 0, soon: 0 });
});

test("one late debt", () => {
  assert.deepEqual(owedCounts([owing(1, -1)], TODAY), { all: 1, late: 1, soon: 0 });
});

test("30 open debts, 12 late and 5 due soon: more than 25 and still every one counts", () => {
  assert.deepEqual(owedCounts(thirty(), TODAY), { all: 30, late: 12, soon: 5 });
});

test("a debt paid in full, or corrected to zero, does not count", () => {
  const debts = [owing(1, -4), owing(2, -4, { status: "paid", amountPesewas: 0 }), owing(3, -4, { status: "paid" }), owing(4, -4, { amountPesewas: 0 })];
  assert.deepEqual(owedCounts(debts, TODAY), { all: 1, late: 1, soon: 0 });
});

test("the counts are people: two debts of one person count once, by the earliest due date", () => {
  const ama = person({ id: "c-ama", name: "Ama" });
  const debts = [debt({ id: "a", amountPesewas: 500, dueDate: day(3, TODAY) }, ama), debt({ id: "b", amountPesewas: 700, dueDate: day(-2, TODAY) }, ama)];
  assert.deepEqual(owedCounts(debts, TODAY), { all: 1, late: 1, soon: 0 });
});

test("the edges of the rule: yesterday is late, today to 7 days ahead is due soon, 8 days or no date is neither", () => {
  const at = (days, today = TODAY) => { const { late, soon } = owedCounts([owing(1, days)], today); return [late, soon]; };
  assert.deepEqual(at(-1), [1, 0], "yesterday");
  assert.deepEqual(at(0), [0, 1], "due today is due soon, not late");
  assert.deepEqual(at(7), [0, 1], "7 days ahead");
  assert.deepEqual(at(8), [0, 0], "8 days ahead");
  assert.deepEqual(at(null), [0, 0], "no due date");
  // The phone's own day, whatever the hour.
  assert.deepEqual(at(0, new Date(2026, 11, 25, 0, 0, 1)), [0, 1], "just after midnight");
  assert.deepEqual(at(0, new Date(2026, 11, 25, 23, 59, 59)), [0, 1], "just before midnight");
});

for (const wide of [false, true]) {
  test(`the screen with 30 debts (${wide ? "wide" : "phone"}): the chips count all of them and Late lists all 12`, async () => {
    await db.debts.bulkAdd(thirty(new Date()));
    const { default: PeopleWhoOweYou } = await loadJsx("src/pos/OwedScreens.jsx");
    const openDebts = { status: "ready", debts: await loadAllUnpaidDebts() };
    const customerResult = { status: "ready", customers: [], reminderEvents: [] };
    setLiveQuery((_deps, query) => (String(query).includes("load outstanding debts") ? openDebts : customerResult));
    const props = { onBack() {}, onNavigate() {}, onCollect() {}, shopName: "Shop", ...(wide ? { layout: { mode: "sidebar", wide: true }, renderDetail: () => null } : {}) };
    const view = render({ type: PeopleWhoOweYou, props });
    flushEffects(view);
    view.rerender();
    const nodes = () => [...walk(view.tree)];
    const marked = (name) => nodes().filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
    const counts = () => marked("data-owed-filter-count").map((node) => textOf(node));
    const rows = () => marked("data-owed-person").length;
    assert.deepEqual(counts(), ["30", "12", "5"]);
    if (wide) assert.equal(textOf(marked("data-owed-count")[0]), "30 people · 12 late");
    nodes().find((node) => node.props?.role === "tab" && node.props["aria-label"] === "Late").props.onClick();
    view.rerender();
    for (let tap = 0; tap < 10 && findButton(view.tree, "Show more"); tap += 1) {
      findButton(view.tree, "Show more").props.onClick();
      view.rerender();
    }
    assert.equal(rows(), 12, "every late person, also the ones past the first 25");
    assert.deepEqual(counts(), ["30", "12", "5"], "the counts stay on every filter");
  });
}
