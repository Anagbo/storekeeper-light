import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, walk } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// rules_global.small_fixes_221 point 4: None left is red on Home's Needs attention card only.
const item = (name, onHandMilli) => product({ name, trackStock: true, onHandMilli, lowStockAtMilli: 3000 });
const chips = (view) => [...walk(view.tree)].filter((node) => node.type === "span" && node.props?.["data-stock-chip"] !== undefined);
const RED = /\bbg-status-red-100\b.*\btext-status-red-950\b.*\bring-status-red-900\b/;

test("the card's None left tag is red; its low tag stays amber", async () => {
  const { default: StockNotice, stockAttention } = await loadJsx("src/pos/StockNotice.jsx");
  for (const wide of [false, true]) {
    const view = render({ type: StockNotice, props: { attention: stockAttention([item("Soap", 0), item("Nail", 1000)]), onNavigate() {}, wide, slim: true } });
    const drawn = chips(view);
    assert.deepEqual(drawn.map((chip) => chip.props["data-stock-chip"]), ["none", "low"]);
    assert.match(drawn[0].props.className, RED);
    assert.doesNotMatch(drawn[1].props.className, /status-red/);
  }
});

test("the None left tag elsewhere keeps its grey", async () => {
  const { default: StockChip } = await loadJsx("src/pos/StockChip.jsx");
  const [chip] = chips(render({ type: StockChip, props: { product: item("Soap", 0) } }));
  assert.doesNotMatch(chip.props.className, /status-red/);
  assert.match(chip.props.className, /bg-\[#E2E8F0\]/);
});
