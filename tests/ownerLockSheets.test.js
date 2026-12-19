import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.owner_lock points 3, 6 and 10: the Set and Unlock sheets on their own, with the saving and checking
// handed in. In the real app they are in ownerLockScreens.test.js and ownerLockScreensEdge.test.js.

let sheets;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const setOnline = (onLine) => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine } });

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  setOnline(true);
  sheets = await loadJsx("src/pos/OwnerLock.jsx");
});
afterEach(() => Object.defineProperty(globalThis, "navigator", realNavigator));

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function open(name, props) {
  const view = render({ type: sheets[name], props });
  const nodes = () => [...walk(view.tree)];
  const sheet = {
    view,
    nodes,
    text: () => textOf(view.tree),
    button: (label) => nodes().find((node) => node.type === "button" && textOf(node) === label),
    input: (id) => nodes().find((node) => node.type === "input" && node.props.id === id),
    label: (id) => textOf(nodes().find((node) => node.type === "label" && node.props.htmlFor === id)),
    title: () => textOf(nodes().find((node) => node.type === "h2")),
    reason: () => nodes().filter((node) => node.props?.["data-field-reason"] !== undefined && node.type === "p").map(textOf),
    errors: () => nodes().filter((node) => node.props?.["data-auth-error"] !== undefined && node.type === "p").map(textOf),
    async type(id, value) { sheet.input(id).props.onChange({ target: { value } }); await sheet.settle(); },
    async submit() { nodes().find((node) => node.type === "form").props.onSubmit({ preventDefault() {} }); await sheet.settle(); },
    async settle() { for (let index = 0; index < 3; index += 1) { view.rerender(); flushEffects(view, { tracked: true }); await tick(); } view.rerender(); },
    close() { for (const instance of view.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup(); }
  };
  return sheet;
}

const PIN = "owner-lock-pin";
const AGAIN = "owner-lock-pin-again";

test("Set: the words, and one reason at a time until the two PINs match", async () => {
  const saved = [];
  const sheet = open("SetLockPin", { onCancel() {}, save: async (pin) => { saved.push(pin); } });
  await sheet.settle();
  assert.equal(sheet.title(), "Set your lock PIN");
  assert.match(sheet.text(), /Locking hides your money, profit and costs\. If you forget the PIN, you must sign in again, and that needs internet\./);
  assert.deepEqual([sheet.label(PIN), sheet.label(AGAIN)], ["Lock PIN (4 digits)", "Type it again"]);
  const state = () => [sheet.reason(), sheet.button("Save and lock").props.disabled];
  assert.deepEqual(state(), [["Type a 4-digit PIN."], true], "empty");
  await sheet.type(PIN, "482");
  assert.deepEqual(state(), [["Type a 4-digit PIN."], true], "3 digits");
  await sheet.type(PIN, "4821");
  assert.deepEqual(state(), [["Type the PIN again."], true]);
  await sheet.type(AGAIN, "4822");
  assert.deepEqual(state(), [["The two PINs do not match."], true]);
  await sheet.submit();
  assert.deepEqual(saved, [], "Enter saves nothing while there is a reason");
  await sheet.type(AGAIN, "4821");
  assert.deepEqual(state(), [[], false]);
  await sheet.submit();
  assert.deepEqual(saved, ["4821"]);
});

test("Set: more than 4 digits are cut, letters are not taken", async () => {
  const sheet = open("SetLockPin", { onCancel() {}, save: async () => {} });
  await sheet.type(PIN, "48a21999");
  assert.equal(sheet.input(PIN).props.value, "4821");
});

test("Set: Saving… while it saves, when Cancel waits; a failure says the phone is not locked and keeps the PINs", async () => {
  let fail;
  let cancelled = 0;
  const sheet = open("SetLockPin", { onCancel() { cancelled += 1; }, save: () => new Promise((resolve, reject) => { fail = reject; }) });
  await sheet.type(PIN, "4821");
  await sheet.type(AGAIN, "4821");
  await sheet.submit();
  assert.equal(sheet.button("Saving…").props.disabled, true);
  assert.equal(sheet.button("Cancel").props.disabled, true);
  const warn = console.warn;
  console.warn = () => {};
  fail(new Error("no storage"));
  await sheet.settle();
  console.warn = warn;
  assert.deepEqual(sheet.errors(), ["The phone could not be locked. Try again."]);
  assert.deepEqual([sheet.input(PIN).props.value, sheet.button("Save and lock").props.disabled], ["4821", false]);
  sheet.button("Cancel").props.onClick();
  assert.equal(cancelled, 1);
});
