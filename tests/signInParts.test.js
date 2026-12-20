import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Sign-in item 1: the shared PIN field (six masked boxes, Show toggle, never autofilled or stored).

async function pinField(props) {
  const { default: PinField } = await loadJsx("src/pos/PinField.jsx");
  return render({ type: PinField, props: { label: "Your PIN (6 digits)", value: "", onChange: () => {}, ...props } }).tree;
}

const inputOf = (tree) => [...walk(tree)].find((node) => node.type === "input");
const boxesOf = (tree) => [...walk(tree)].filter((node) => node.props?.["data-pin-box"] !== undefined);

test("PinField: one numeric input, autofill off, never a password input", async () => {
  const input = inputOf(await pinField({}));
  assert.equal(input.props.inputMode, "numeric");
  assert.equal(input.props.autoComplete, "off");
  assert.notEqual(input.props.type, "password");
  assert.equal(input.props.maxLength, 6);
  assert.equal(input.props["data-lpignore"], "true");
});

test("PinField: typing keeps only six digits", async () => {
  let typed = null;
  const input = inputOf(await pinField({ onChange: (value) => { typed = value; } }));
  input.props.onChange({ target: { value: "12a3 4-5678" } });
  assert.equal(typed, "123456");
});

test("PinField: masked boxes show dots, never the digits", async () => {
  const tree = await pinField({ value: "4829" });
  const boxes = boxesOf(tree);
  assert.equal(boxes.length, 6);
  assert.equal(boxes.map(textOf).join(""), "");
  assert.equal(inputOf(tree).props.style.WebkitTextSecurity, "disc");
});

test("PinField: invalid outlines the boxes red and links the message", async () => {
  const tree = await pinField({ value: "123456", invalid: true, describedBy: "err" });
  for (const box of boxesOf(tree)) assert.match(box.props.className, /border-status-error/);
  assert.equal(inputOf(tree).props["aria-invalid"], true);
  assert.equal(inputOf(tree).props["aria-describedby"], "err");
});

test("PinField: the Show toggle is a 48px button named Show", async () => {
  const tree = await pinField({});
  const show = [...walk(tree)].find((node) => node.type === "button");
  assert.equal(textOf(show), "Show");
  assert.equal(show.props["aria-pressed"], false);
  assert.match(show.props.className, /min-h-12/);
});

test("PinField: the toggle reads Hide while the digits show, and each field toggles on its own", async () => {
  const { default: PinField } = await loadJsx("src/pos/PinField.jsx");
  const field = () => ({ type: PinField, props: { label: "New PIN (6 digits)", value: "482913", onChange: () => {} } });
  const root = render({ type: "div", props: { children: [field(), field()] } });
  const toggles = () => [...walk(root.tree)].filter((node) => node.type === "button");
  const words = () => toggles().map((node) => [textOf(node), node.props["aria-pressed"]]);
  const width = toggles()[0].props.className;
  toggles()[0].props.onClick();
  root.rerender();
  assert.deepEqual(words(), [["Hide", true], ["Show", false]]);
  assert.equal(boxesOf(root.tree).map(textOf).join(""), "482913");
  assert.equal(toggles()[0].props.className, width, "the same classes: a fixed width");
  toggles()[0].props.onClick();
  root.rerender();
  assert.deepEqual(words(), [["Show", false], ["Show", false]]);
});

// UI polish 3, item 2: the focus ring follows the boxes (the active box, rounded), not a square
// around the whole row; the input draws no outline of its own.
test("PinField: focus rings the active box only", async () => {
  const { default: PinField } = await loadJsx("src/pos/PinField.jsx");
  const root = render({ type: PinField, props: { label: "Your PIN (6 digits)", value: "12", onChange: () => {} } });
  const classSet = (node) => new Set(node.props.className.split(/\s+/));
  const before = boxesOf(root.tree).map(classSet);
  assert.equal(boxesOf(root.tree).filter((box) => box.props["data-pin-active"] !== undefined).length, 0);
  inputOf(root.tree).props.onFocus();
  const tree = root.rerender().tree;
  const boxes = boxesOf(tree);
  const active = boxes.filter((box) => box.props["data-pin-active"] !== undefined);
  assert.equal(active.length, 1);
  assert.equal(boxes.indexOf(active[0]), 2, "the box the next digit goes into");
  const ring = classSet(active[0]);
  assert.ok(ring.has("ring-2") && ring.has("ring-[#0F172A]") && ring.has("rounded-[12px]"));
  assert.notDeepEqual(ring, before[2]);
  for (const [index, box] of boxes.entries()) if (index !== 2) assert.deepEqual(classSet(box), before[index], `box ${index} unchanged`);
  assert.equal(inputOf(tree).props.style.outline, "none");
  assert.ok(!/(^|\s)outline-none(\s|$)/.test(inputOf(tree).props.className), "no outline-none class, so the global rule does not ring the row");
  inputOf(tree).props.onBlur();
  assert.equal(boxesOf(root.rerender().tree).filter((box) => box.props["data-pin-active"] !== undefined).length, 0);
});

test("PinField: pasting keeps the digits only, cuts at six, and never reaches the input as text", async () => {
  let typed = null;
  const input = inputOf(await pinField({ onChange: (value) => { typed = value; } }));
  let prevented = false;
  input.props.onPaste({ clipboardData: { getData: () => " 482 913-77 " }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(typed, "482913");
  typed = null;
  input.props.onPaste({ clipboardData: { getData: () => "abc" }, preventDefault: () => {} });
  assert.equal(typed, null, "a paste with no digits changes nothing");
});
