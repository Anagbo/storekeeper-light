import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { posText } from "../src/pos/i18n.js";
import { loadUnpaidDebtPage } from "../src/pos/owed.js";
import { debt, person } from "./helpers/builders.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";

// Phone review item 6 (25 Nov 2026), Owed list 32: with Late or Due soon on, the tile above the list
// shows only those people's total, so it reads "Late · GH₵X" or "Due soon · GH₵X", never "Total owed to
// you" with a filtered number. All keeps "Total owed to you".

globalThis.HTMLElement ??= class {};
after(async () => { setLiveQuery(null); db.close(); await db.delete(); });
beforeEach(async () => { setLiveQuery(null); await db.debts.clear(); });

const dayOffset = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
// owed_redesign (20 Dec 2026): the label and total sit in data-owed-figure (Add debt is in the same card), and
// the filters are count tiles whose accessible name is the label.
const tile = (tree) => textOf([...walk(tree)].find((node) => node.props?.["data-owed-figure"] !== undefined)).replace(/\s+/g, " ").trim();
const filterButton = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && node.props?.["aria-label"] === label);

async function owedList() {
  const owing = (id, name, amountPesewas, days) => debt({ id, amountPesewas, dueDate: dayOffset(days) }, person({ id: `c-${id}`, name }));
  await db.debts.bulkPut([owing("d1", "Ama", 8000, -3), owing("d2", "Kofi", 3000, 1), owing("d3", "Esi", 5000, 20)]);
  const { default: PeopleWhoOweYou } = await loadJsx("src/pos/OwedScreens.jsx");
  const firstPage = { status: "ready", ...(await loadUnpaidDebtPage()) };
  const customerResult = { status: "ready", customers: [], reminderEvents: [] };
  setLiveQuery((_deps, query) => (String(query).includes("load outstanding debts") ? firstPage : String(query).includes("search outstanding") ? null : customerResult));
  const view = render({ type: PeopleWhoOweYou, props: { onBack() {}, onNavigate() {}, onCollect() {}, shopName: "Shop" } });
  flushEffects(view);
  view.rerender();
  return view;
}

test("All: Still owed to you now with everyone's total", async () => {
  const view = await owedList();
  assert.equal(tile(view.tree), `${posText("owed.stillOwedNow")}${screenMoney(16000)}`);
});

test("Late and Due soon: the tile names the filter with its total; All brings Total owed to you back", async () => {
  const view = await owedList();
  filterButton(view.tree, "Late").props.onClick();
  view.rerender();
  assert.equal(tile(view.tree), `Late · ${screenMoney(8000)}`);
  assert.ok(!tile(view.tree).includes(posText("owed.stillOwedNow")));
  filterButton(view.tree, "Due soon").props.onClick();
  view.rerender();
  assert.equal(tile(view.tree), `Due soon · ${screenMoney(3000)}`);
  filterButton(view.tree, "All").props.onClick();
  view.rerender();
  assert.equal(tile(view.tree), `${posText("owed.stillOwedNow")}${screenMoney(16000)}`);
});
