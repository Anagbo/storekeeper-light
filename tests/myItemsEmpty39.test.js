import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";

// rules_global.items_page (24 and 29 Dec 2026): with no items one panel with the hint "You have no items yet. Add one or
// choose from the starter list.", then Add from starter list, Upload items and + New item; no Find item, no tiles, no
// stock buttons.
// PHONE LAYOUT (30 Dec 2026), with items: no hint; + New item, Add from starter list and Upload items in one row under
// the title, then Find item and the item list. Wide: the last two end the list, never under an empty line.

const HINT = "You have no items yet. Add one or choose from the starter list.";
afterEach(() => setLiveQuery(null));

async function show(products, { params = {}, wide = false } = {}) {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  setLiveQuery(() => ({ products, error: "" }));
  return render({ type: ItemScreens, props: { route: "MyItems", params, wide, layoutMode: wide ? "sidebar" : "phone", onBack() {}, onNavigate() {} } });
}
const many = (count) => Array.from({ length: count }, (_, index) => product({ id: productIdFor(index + 1), name: `Item ${index + 1}`, defaultPricePesewas: 500 }));

// The screen's pieces in document order.
function order(tree) {
  const out = [];
  for (const node of walk(tree)) {
    if (!node.props) continue;
    if (node.type === "h1") out.push("title");
    else if (node.type === "input") out.push("Find item");
    else if (node.props["data-empty-hint"] !== undefined) out.push("hint");
    else if (node.type === "button") {
      // What is read aloud: the three buttons of the phone's row show shorter words.
      const text = (node.props["aria-label"] ?? textOf(node)).replace(/\s+/g, " ").trim();
      if (/New item$/.test(text)) out.push("+ New item");
      else if (/^(Add from starter list|Upload items)$/.test(text)) out.push(text);
      else if (node.props["data-item-filter"] !== undefined) out.push(`filter ${node.props["data-item-filter"]}`);
      else if (/^(Stock arrived|Count stock)$/.test(text)) out.push(text);
      else if (/^(Back|Menu)/.test(text) || node.props["aria-label"] === "Back") continue;
      else out.push("item");
    }
  }
  return out.filter((entry, index, all) => entry !== "item" || all[index - 1] !== "item");
}

test("39 empty, phone and wide: the title, the hint and the three buttons, nothing else", async () => {
  for (const wide of [false, true]) {
    const view = await show([], { wide });
    assert.deepEqual(order(view.tree), ["title", "hint", "Add from starter list", "Upload items", "+ New item"], `wide: ${wide}`);
    const hint = [...walk(view.tree)].find((node) => node.props?.["data-empty-hint"] !== undefined);
    assert.equal(textOf(hint), HINT);
    assert.match(hint.props.className, /text-\[17px\]/);
    const buttons = [...walk(view.tree)].find((node) => node.props?.["data-items-none-buttons"] !== undefined);
    const looks = [...walk(buttons)].filter((node) => node.type === "button").map((node) => node.props["data-look"]);
    assert.deepEqual(looks, ["other", "other", "main"], "the starter list and Upload items outlined, New item green");
  }
});

// items_page point 4, changed by the owner (24 Dec 2026 11:42): "has NO item cap: it shows at every item count". It was
// hidden above 20 items. Upload items beside or under it since 29 Dec 2026.
// Phone since 30 Dec 2026: in the row under the title, so under an empty filter too.
test("39: the starter list and Upload items are offered at every item count; under an empty filter only on the phone", async () => {
  const offers = async (...args) => order((await show(...args)).tree).filter((entry) => /starter list|Upload/.test(entry));
  const both = ["Add from starter list", "Upload items"];
  for (const wide of [false, true]) {
    for (const count of [1, 20, 21, 180]) assert.deepEqual(await offers(many(count), { wide }), both, `${count}, wide: ${wide}`);
    // Nothing is counted, so None left has no rows.
    assert.deepEqual(await offers(many(3), { wide, params: { itemsFilter: "none" } }), wide ? [] : both, `an empty filter, wide: ${wide}`);
  }
});

test("39 with items: no hint; the row of three under the title, Find item, the filters, the list, then the bottom bar", async () => {
  const view = await show([product({ id: productIdFor(1), name: "Bread", defaultPricePesewas: 500 }), product({ id: productIdFor(2), name: "Water", defaultPricePesewas: 0 })]);
  assert.deepEqual(order(view.tree), ["title", "+ New item", "Add from starter list", "Upload items", "Find item", "filter all", "filter low", "filter none", "item", "Stock arrived", "Count stock"]);
  assert.doesNotMatch(textOf(view.tree), /You have no items yet/);
});
