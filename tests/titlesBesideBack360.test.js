import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shortSaveName } from "../src/pos/saveLabel.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";
import { screenHeader } from "./helpers/screenHeader.js";

// Screens 29, 40, 42: a long name must never push the title past two lines at 360px.
const LONG = "Nana Akosua Frimpomaa-Boateng Asantewaa Special Groundnut Paste Large";

// rules_global.screen_hierarchy (20 Dec 2026): a header title is never cut off; it wraps from the left.
test("42 Delete item: the whole name is the shared header's title, never cut off", async () => {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  const view = render({ type: ItemScreens, props: { route: "DeleteItem", params: { itemId: productIdFor(1), itemName: LONG }, onBack() {}, onNavigate() {}, onReturnToItems() {} } });
  assert.equal(screenHeader(view.tree).title, LONG);
  assert.ok(![...walk(screenHeader(view.tree).bar)].some((node) => /line-clamp|truncate/.test(node.props?.className ?? "")));
});

test("42 Delete item: the Keep button uses the short name, so it stays within two lines", async () => {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  const view = render({ type: ItemScreens, props: { route: "DeleteItem", params: { itemId: productIdFor(1), itemName: LONG }, onBack() {}, onNavigate() {}, onReturnToItems() {} } });
  const keep = [...walk(view.tree)].find((node) => node.type === "button" && /^Keep /.test(textOf(node)));
  assert.ok(keep, "Keep button");
  assert.equal(textOf(keep), `Keep ${shortSaveName(LONG)}`);
  assert.ok(textOf(keep).length <= 16);
  // The full name is still on the screen in the confirmation heading.
  assert.ok([...walk(view.tree)].some((node) => node.type === "h2" && textOf(node).includes(LONG)), "full name in the question");
});

test("40 Edit item: the shared header shows the whole name, which also stays in the Name field", async () => {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  setLiveQuery(() => product({ id: productIdFor(1), name: LONG, defaultPricePesewas: 500 }));
  try {
    const view = render({ type: ItemScreens, props: { route: "EditItem", params: { itemId: productIdFor(1) }, onBack() {}, onNavigate() {} } });
    const nodes = [...walk(view.tree)];
    assert.equal(screenHeader(view.tree).title, LONG);
    assert.ok(screenHeader(view.tree).back, "Back by its accessible name");
    assert.ok(nodes.some((node) => node.type === "input" && node.props.value === LONG), "full name is in the Name input");
  } finally {
    setLiveQuery(null);
  }
});

test("29 Debtor detail: the name in the header card is limited to two lines, not cut to one", () => {
  const source = readFileSync(new URL("../src/pos/DebtCollection.jsx", import.meta.url), "utf8");
  const line = source.split("\n").find((row) => row.includes("{displayName(data.name)}</strong>"));
  assert.ok(line, "name element");
  assert.match(line, /line-clamp-2/);
  assert.match(line, /break-words/);
  assert.doesNotMatch(line, /truncate/);
  // "block" would replace the clamp's display value and let the name run to five lines.
  assert.ok(!line.includes(' block '), 'no block class');
});
