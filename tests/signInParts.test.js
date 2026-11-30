import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Sign-in item 1: the shared PIN field (six masked boxes, Show toggle, never autofilled or stored).
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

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
  for (const box of boxesOf(tree)) assert.match(box.props.className, /border-\[#B91C1C\]/);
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

test("the shared parts never log, store or put a PIN in a message", () => {
  for (const file of ["src/pos/PinField.jsx", "src/pos/AuthForm.jsx"]) {
    const text = source(file);
    assert.doesNotMatch(text, /console\.|localStorage|sessionStorage|appDb|indexedDB/, file);
  }
});
