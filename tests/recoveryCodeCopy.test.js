import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 76 Copy code (phone test 1, 12 Dec 2026): on http://PC_IP the browser hides the clipboard and
// Copy code did nothing. Now: the normal clipboard, then the older copy (a hidden field and
// execCommand("copy"), removed afterwards); only when both fail the label stays Copy code and the line
// "Could not copy. Write the code on paper." shows under the button. The code is never logged.

const CODE = "K7MQ-4XPD-9TWE";
const FAILED = "Could not copy. Write the code on paper.";
const app = await loadJsx("tests/helpers/signInEntry.js");
const { copyWithHiddenField } = await loadJsx("src/pos/ConnectScreens.jsx");
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const originals = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
let logged;

beforeEach(() => {
  app.resetBrowserBack();
  app.holdRecoveryCode(CODE);
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => logged.push(args.map(String).join(" "));
});
afterEach(() => {
  for (const name of consoleMethods) console[name] = originals[name];
  for (const line of logged) assert.equal(line.includes(CODE), false, "the code is never logged");
  app.dropRecoveryCode();
});

const nodes = (view) => [...walk(view.tree)];
const copyButton = (view) => nodes(view).find((node) => node.type === "button" && /^(Copy code|Copied)$/.test(textOf(node)));
const failLine = (view) => nodes(view).find((node) => node.props?.["data-copy-failed"] !== undefined);
const doneButton = (view) => nodes(view).filter((node) => /Button$/.test(node.type?.name ?? "") || node.type === "button").find((node) => textOf(node).trim() === "Done");
const tickBox = (view) => nodes(view).find((node) => node.type === "input" && node.props?.type === "checkbox");

async function tapCopy(view) {
  copyButton(view).props.onClick();
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  view.rerender();
}

test("the clipboard copies: Copied for two seconds, then Copy code; no failure line", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const copied = [];
  const view = render({ type: app.RecoveryCode, props: { onDone() {}, clipboard: { writeText: async (text) => { copied.push(text); } }, fallbackCopy: () => assert.fail("not needed") } });
  await tapCopy(view);
  assert.deepEqual(copied, [CODE]);
  assert.equal(textOf(copyButton(view)), "Copied");
  assert.equal(failLine(view), undefined);
  t.mock.timers.tick(1999);
  view.rerender();
  assert.equal(textOf(copyButton(view)), "Copied");
  t.mock.timers.tick(1);
  view.rerender();
  assert.equal(textOf(copyButton(view)), "Copy code");
  t.mock.timers.reset();
});

test("no clipboard (http on a phone): the older copy works and shows Copied", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const copied = [];
  const view = render({ type: app.RecoveryCode, props: { onDone() {}, clipboard: undefined, fallbackCopy: (text) => { copied.push(text); return true; } } });
  await tapCopy(view);
  assert.deepEqual(copied, [CODE]);
  assert.equal(textOf(copyButton(view)), "Copied");
  assert.equal(failLine(view), undefined);
  t.mock.timers.reset();
});

test("the clipboard refuses, the older copy works: Copied", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = render({ type: app.RecoveryCode, props: { onDone() {}, clipboard: { writeText: async () => { throw new Error("denied"); } }, fallbackCopy: () => true } });
  await tapCopy(view);
  assert.equal(textOf(copyButton(view)), "Copied");
  t.mock.timers.reset();
});

test("both refuse: the label stays Copy code and the line shows; the tick row and Done work as before", async () => {
  let done = 0;
  const view = render({ type: app.RecoveryCode, props: { onDone() { done += 1; }, clipboard: { writeText: async () => { throw new Error("denied"); } }, fallbackCopy: () => false } });
  await tapCopy(view);
  assert.equal(textOf(copyButton(view)), "Copy code");
  assert.equal(textOf(failLine(view)), FAILED);
  assert.equal(failLine(view).props.role, "status", "announced");
  assert.equal(textOf(view.tree).includes("denied"), false);
  // The line is under the button.
  const order = nodes(view);
  assert.ok(order.indexOf(failLine(view)) > order.indexOf(copyButton(view)));
  assert.equal(doneButton(view).props.disabled, true, "Done waits for the tick");
  tickBox(view).props.onChange({ target: { checked: true } });
  view.rerender();
  assert.equal(doneButton(view).props.disabled, false);
  doneButton(view).props.onClick();
  assert.equal(done, 1);
});

test("the older copy: a hidden read-only field, emptied and removed after execCommand", () => {
  const added = [];
  const box = { value: "", style: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, select() { this.selected = this.value; }, remove() { this.removed = true; } };
  const doc = { body: { appendChild(node) { added.push(node); } }, createElement: () => box, execCommand: (command) => command === "copy" && box.selected === CODE };
  assert.equal(copyWithHiddenField(CODE, doc), true);
  assert.equal(added.length, 1);
  assert.equal(box.attributes.readonly, "");
  assert.equal(box.value, "", "emptied");
  assert.equal(box.removed, true, "removed");
  assert.equal(copyWithHiddenField(CODE, { ...doc, execCommand: () => false }), false);
  assert.equal(copyWithHiddenField(CODE, { ...doc, execCommand: () => { throw new Error("no"); } }), false);
  assert.equal(copyWithHiddenField(CODE, null), false);
});
