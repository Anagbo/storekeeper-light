import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

test("Items and Amount expose one selected radio, named actions and arrow navigation", async () => {
  const { default: Switch } = await loadJsx("src/pos/SellModeSwitch.jsx");
  for (const mode of ["items", "amount"]) {
    let changes = 0;
    const view = render({ type: Switch, props: { mode, onChange: () => changes++ } });
    const nodes = [...walk(view.tree)];
    assert.equal(nodes.find(n => n.props?.role === "radiogroup").props["aria-label"], "How are you selling?");
    const radios = nodes.filter(n => n.props?.role === "radio");
    assert.deepEqual(radios.map(textOf), ["Items", "Amount"]);
    assert.deepEqual(radios.map(n => n.props["aria-label"]), ["Sell with items", "Sell by amount"]);
    const selected = radios.find(n => n.props["aria-checked"]);
    assert.equal(textOf(selected).toLowerCase(), mode);
    assert.equal(selected.props.tabIndex, 0);
    const other = radios.find(n => !n.props["aria-checked"]);
    assert.equal(other.type, "button");
    other.props.onClick();
    selected.props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
    assert.equal(changes, 2);
    // Space and Enter are the button's own click (native activation); other keys change nothing.
    selected.props.onKeyDown({ key: "Tab", preventDefault() {} });
    assert.equal(changes, 2);
  }
});
