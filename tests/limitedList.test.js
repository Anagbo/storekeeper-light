import assert from "node:assert/strict";
import { test } from "node:test";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.list_limit, the shared part: 5 rows, Show more adds 5, Show less goes back to 5 and is there only
// while more than 5 show; a new filter or search starts again at 5.

const ROWS = Array.from({ length: 12 }, (_, index) => `Row ${index + 1}`);

async function show(props) {
  const { LimitedList } = await loadJsx("src/pos/LimitedList.jsx");
  const element = { type: LimitedList, props: { rows: ROWS, children: (shownRows) => shownRows.map((row) => ({ type: "li", props: { children: row } })), ...props } };
  const view = render(element);
  const settle = () => { flushEffects(view); view.rerender(); };
  settle();
  return {
    view,
    element,
    settle,
    count: () => [...walk(view.tree)].filter((node) => node.type === "li").length,
    button: (label) => findButton(view.tree, label),
    tap(label) { findButton(view.tree, label).props.onClick(); settle(); }
  };
}

test("5 rows at first, Show more adds 5, Show less goes back to 5", async () => {
  const list = await show();
  assert.equal(list.count(), 5);
  assert.equal(textOf(list.button("Show more")), "Show more");
  assert.equal(list.button("Show less"), null, "no Show less at 5 rows");
  list.tap("Show more");
  assert.equal(list.count(), 10);
  assert.ok(list.button("Show more") && list.button("Show less"), "both while some are hidden");
  list.tap("Show more");
  assert.equal(list.count(), 12);
  assert.equal(list.button("Show more"), null, "no Show more when every row shows");
  list.tap("Show less");
  assert.equal(list.count(), 5);
  assert.equal(list.button("Show less"), null);
});

test("five rows or fewer: no button at all", async () => {
  for (const count of [0, 3, 5]) {
    const list = await show({ rows: ROWS.slice(0, count) });
    assert.equal(list.count(), count);
    assert.deepEqual([list.button("Show more"), list.button("Show less")], [null, null], `${count} rows`);
  }
});

test("a new filter or search starts again at 5, also when it goes back to the first one", async () => {
  const list = await show({ resetKey: "all|" });
  list.tap("Show more");
  assert.equal(list.count(), 10);
  for (const resetKey of ["low|", "low|ric", "all|"]) {
    list.element.props.resetKey = resetKey;
    list.view.rerender();
    list.settle();
    assert.equal(list.count(), 5, resetKey);
    list.tap("Show more");
    assert.equal(list.count(), 10, resetKey);
  }
});

test("a list that loads in pages asks for the next page only when every loaded row shows", async () => {
  let loads = 0;
  const list = await show({ rows: ROWS.slice(0, 8), hasMore: true, onLoadMore: () => { loads += 1; } });
  list.tap("Show more");
  assert.deepEqual([list.count(), loads], [8, 0], "the loaded rows first");
  list.tap("Show more");
  assert.equal(loads, 1);
});
