import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { posText } from "../src/pos/i18n.js";
import { groupUnpaidDebts, isDebtDueSoon, isDebtLate, loadUnpaidDebtPage, owedFilterCounts } from "../src/pos/owed.js";
import { debt, person } from "./helpers/builders.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.owed_redesign (20 Dec 2026), the Owed list 32 on the phone: the summary card with Add debt inside,
// the three count tiles in place of the chips (counts from the loaded list), and the customer cards whose late
// tag reads "Late {n} days" ("Late 1 day" for one day; layout-v2-words.md). Edge: tests/owedRedesignEdge.test.js.

globalThis.HTMLElement ??= class {};
after(async () => { setLiveQuery(null); db.close(); await db.delete(); });
beforeEach(async () => { setLiveQuery(null); await db.debts.clear(); });

const dayOffset = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const nodes = (tree) => [...walk(tree)];
const byData = (tree, name) => nodes(tree).filter((node) => node.props?.[name] !== undefined);
const clean = (text) => text.replace(/\s+/g, " ").trim();
const tiles = (tree) => nodes(tree).filter((node) => node.type === "button" && node.props?.role === "tab");
const tile = (tree, label) => tiles(tree).find((node) => node.props["aria-label"] === label);
const cards = (tree) => byData(tree, "data-owed-person");
const cardName = (card) => textOf(nodes(card).find((node) => node.props?.["data-party-name"] !== undefined));

// Ama is 3 days late, Kofi 1 day late, Esi is due tomorrow (due soon), Yaw in 20 days.
const PEOPLE = [["d1", "Ama", 8000, -3], ["d2", "Kofi", 3000, -1], ["d3", "Esi", 5000, 1], ["d4", "Yaw", 2000, 20]];

async function owedList() {
  const owing = ([id, name, amountPesewas, days]) => debt({ id, amountPesewas, dueDate: dayOffset(days) }, person({ id: `c-${id}`, name }));
  await db.debts.bulkPut(PEOPLE.map(owing));
  const { default: PeopleWhoOweYou } = await loadJsx("src/pos/OwedScreens.jsx");
  const firstPage = { status: "ready", ...(await loadUnpaidDebtPage()) };
  const customerResult = { status: "ready", customers: [], reminderEvents: [] };
  setLiveQuery((_deps, query) => (String(query).includes("load outstanding debts") ? firstPage : String(query).includes("search outstanding") ? null : customerResult));
  const view = render({ type: PeopleWhoOweYou, props: { onBack() {}, onNavigate() {}, onCollect() {}, shopName: "Shop" } });
  flushEffects(view);
  view.rerender();
  return { view, firstPage };
}

test("the late tag: Late 5 days, Late 1 day, none when not late (0 days late is Due today)", async () => {
  const { dueTag } = await loadJsx("src/pos/PartyCard.jsx");
  const today = "2026-12-20";
  const at = (dueDate) => dueTag(dueDate, { today, wording: "owed" });
  assert.deepEqual({ ...at("2026-12-15") }, { tone: "red", days: -5, label: "Late 5 days" });
  assert.deepEqual({ ...at("2026-12-19") }, { tone: "red", days: -1, label: "Late 1 day" });
  assert.equal(posText("owed.lateOneDay"), "Late 1 day");
  // Due today (0 days) and later are not late: no Late tag, the existing due words.
  for (const [dueDate, label] of [["2026-12-20", "Due today"], ["2026-12-21", "Due tomorrow"], ["2026-12-25", "Due in 5 days"]]) {
    const tag = at(dueDate);
    assert.equal(tag.label, label);
    assert.notEqual(tag.tone, "red");
    assert.doesNotMatch(tag.label, /^Late/);
  }
  // Home and the other screens keep their own late words.
  assert.equal(dueTag("2026-12-15", { today }).label, "Late by 5 days");
});

test("the counts equal the filtered list lengths, from the people already loaded", async () => {
  const { view, firstPage } = await owedList();
  const people = groupUnpaidDebts(firstPage.debts, []);
  const counts = owedFilterCounts(people);
  assert.deepEqual(counts, { all: 4, late: 2, soon: 1 });
  assert.equal(counts.late, people.filter((customer) => isDebtLate(customer.debt)).length);
  assert.equal(counts.soon, people.filter((customer) => isDebtDueSoon(customer.debt)).length);
  for (const [label, filter] of [["All", "all"], ["Late", "late"], ["Due soon", "soon"]]) {
    tile(view.tree, label).props.onClick();
    view.rerender();
    const shown = textOf(byData(tile(view.tree, label), "data-owed-filter-count")[0]);
    assert.equal(shown, String(counts[filter]), `${label}: the tile shows its count`);
    assert.equal(cards(view.tree).length, counts[filter], `${label}: the count is the number of cards listed`);
  }
});

test("the tiles keep the chips' state: one selected at a time, All by default, the shared selected look", async () => {
  const { view } = await owedList();
  const state = () => tiles(view.tree).map((node) => [node.props["aria-label"], node.props["aria-selected"], node.props["data-selected"]]);
  assert.deepEqual(state(), [["All", true, "true"], ["Late", false, "false"], ["Due soon", false, "false"]], "All by default");
  tile(view.tree, "Late").props.onClick();
  view.rerender();
  assert.deepEqual(state(), [["All", false, "false"], ["Late", true, "true"], ["Due soon", false, "false"]]);
  for (const node of tiles(view.tree)) {
    const selected = node.props["aria-selected"];
    assert.equal(node.props["data-chip"], "view", "the shared view chip");
    assert.equal(nodes(node).some((child) => child.props?.["data-chip-tick"] !== undefined), selected, `${node.props["aria-label"]}: the tick only when selected`);
    assert.equal(/border-primary-alt bg-light/.test(node.props.className), selected, `${node.props["aria-label"]}: the selected look only when selected`);
    // owed_redesign 2: 56px or taller, labels 17px.
    assert.match(node.props.className, /(^|\s)min-h-14(\s|$)/, "56px or taller");
    assert.match(node.props.className, /text-\[17px\]/, "17px labels");
  }
});

test("Add debt is inside the summary card, with the label and the total", async () => {
  const { view } = await owedList();
  const [summary] = byData(view.tree, "data-owed-summary");
  assert.ok(summary, "the summary card");
  const inside = nodes(summary).filter((node) => node.type === "button").map((node) => clean(textOf(node)));
  assert.deepEqual(inside, ["+ Add debt"], "Add debt inside the summary card");
  const everywhere = nodes(view.tree).filter((node) => node.type === "button" && clean(textOf(node)) === "+ Add debt");
  assert.equal(everywhere.length, 1, "only one Add debt, the one in the card");
  assert.match(clean(textOf(byData(summary, "data-owed-figure")[0])), new RegExp(`^${posText("owed.stillOwedNow")}`));
  // The summary card is the first thing on the page, above the tiles.
  const order = nodes(view.tree).filter((node) => node.props?.["data-owed-summary"] !== undefined || node.props?.["data-owed-tiles"] !== undefined).map((node) => (node.props["data-owed-tiles"] !== undefined ? "tiles" : "summary"));
  assert.deepEqual(order, ["summary", "tiles"]);
});

test("the Late tag is drawn only on the late cards", async () => {
  const { view } = await owedList();
  const tagOf = (card) => clean(textOf(nodes(card).find((node) => node.props?.["data-party-tag"] !== undefined) ?? { props: {} }));
  const byName = Object.fromEntries(cards(view.tree).map((card) => [cardName(card), tagOf(card)]));
  assert.deepEqual(byName, { Ama: "Late 3 days", Kofi: "Late 1 day", Esi: "Due tomorrow", Yaw: "Due in 20 days" });
  for (const card of cards(view.tree)) {
    const late = ["Ama", "Kofi"].includes(cardName(card));
    const red = nodes(card).some((node) => node.props?.["data-status-tag"] === "red");
    assert.equal(red, late, `${cardName(card)}: the late colour only when late`);
    assert.equal(/Late/.test(tagOf(card)), late, `${cardName(card)}: a Late tag only when late`);
  }
});
