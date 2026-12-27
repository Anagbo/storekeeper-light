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
  sheets = { ...await loadJsx("src/pos/OwnerLock.jsx"), ...await loadJsx("src/pos/LockPinSettings.jsx") };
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
    x: () => nodes().find((node) => node.type === "button" && node.props["aria-label"] === "Close"),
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

const unlockProps = (extra) => ({ onCancel() {}, onUnlocked() {}, onForgot() {}, check: async () => ({ status: "wrong" }), readWait: async () => 0, ...extra });

test("Unlock: the words; the 4th digit checks the PIN; wrong, then right", async () => {
  const typed = [];
  let unlocked = 0;
  const sheet = open("UnlockPhone", unlockProps({ onUnlocked() { unlocked += 1; }, check: async (pin) => { typed.push(pin); return { status: pin === "4821" ? "ok" : "wrong" }; } }));
  await sheet.settle();
  assert.deepEqual([sheet.title(), sheet.label(PIN)], ["Enter your lock PIN", "Lock PIN (4 digits)"]);
  assert.ok(sheet.button("Forgot your PIN?"));
  assert.deepEqual([Boolean(sheet.x()), sheet.button("Cancel")], [true, undefined], "the X, and no Cancel");
  assert.match(sheet.text(), /Sign in again to unlock\. This needs internet\./);
  await sheet.type(PIN, "111");
  assert.deepEqual([typed, sheet.errors()], [[], []]);
  await sheet.type(PIN, "1111");
  assert.deepEqual([typed, sheet.errors(), sheet.input(PIN).props.value, unlocked], [["1111"], ["That PIN is not right. Try again."], "", 0]);
  await sheet.type(PIN, "4");
  assert.deepEqual(sheet.errors(), [], "the line goes with the next digit");
  await sheet.type(PIN, "4821");
  assert.equal(unlocked, 1);
});

test("Unlock: Checking… while the PIN is checked, and one check at a time", async () => {
  let answer;
  let checks = 0;
  const sheet = open("UnlockPhone", unlockProps({ check: () => { checks += 1; return new Promise((resolve) => { answer = resolve; }); } }));
  await sheet.type(PIN, "1111");
  assert.deepEqual(sheet.reason(), ["Checking…"]);
  await sheet.type(PIN, "2222");
  assert.equal(checks, 1);
  answer({ status: "wrong" });
  await sheet.settle();
  assert.deepEqual(sheet.errors(), ["That PIN is not right. Try again."]);
});

test("Unlock: the fifth wrong PIN starts the wait; a wait already running shows as the sheet opens, and ends", async () => {
  let time = 1_000_000;
  const now = () => time;
  const words = ["Too many tries. Wait 1 minute."];
  const timer = (sheet) => textOf(sheet.nodes().find((node) => node.props?.role === "timer"));
  const fifth = open("UnlockPhone", unlockProps({ now, check: async () => ({ status: "wait", seconds: 60 }) }));
  await fifth.type(PIN, "1111");
  assert.deepEqual([fifth.errors(), timer(fifth), fifth.input(PIN).props.disabled], [words, "You can type again in 60 seconds.", true]);
  fifth.close();

  const reopened = open("UnlockPhone", unlockProps({ now, readWait: async () => 40 }));
  await reopened.settle();
  assert.deepEqual([reopened.errors(), timer(reopened), reopened.input(PIN).props.disabled], [words, "You can type again in 40 seconds.", true]);
  time += 39_000;
  await reopened.settle();
  assert.equal(timer(reopened), "You can type again in 1 second.");
  time += 1000;
  await reopened.settle();
  assert.deepEqual([reopened.errors(), reopened.input(PIN).props.disabled], [[], undefined]);
  reopened.close();
});

test("Unlock offline: the offline line takes the place of the Forgot line; Forgot and the X answer", async () => {
  setOnline(false);
  const calls = [];
  const sheet = open("UnlockPhone", unlockProps({ onForgot() { calls.push("forgot"); }, onCancel() { calls.push("cancel"); } }));
  await sheet.settle();
  assert.match(sheet.text(), /You are offline\. Signing in again needs internet\./);
  assert.doesNotMatch(sheet.text(), /Sign in again to unlock/);
  sheet.button("Forgot your PIN?").props.onClick();
  sheet.x().props.onClick();
  assert.deepEqual(calls, ["forgot", "cancel"]);
});

const YOURS = "owner-lock-your-pin";
const sheetProps = (extra) => ({ onCancel() {}, onDone() {}, readWait: async () => 0, ...extra });

test("Change: the words, one reason at a time, and both PINs handed over; done closes it", async () => {
  const calls = [];
  const sheet = open("ChangeLockPin", sheetProps({ onDone() { calls.push("done"); }, change: async (...pins) => { calls.push(pins); return { status: "ok" }; } }));
  await sheet.settle();
  assert.equal(sheet.title(), "Change lock PIN");
  assert.deepEqual([YOURS, PIN, AGAIN].map(sheet.label), ["Your lock PIN", "New lock PIN (4 digits)", "Type it again"]);
  const state = () => [sheet.reason(), sheet.button("Save PIN").props.disabled];
  await sheet.type(PIN, "7305");
  await sheet.type(AGAIN, "7305");
  assert.deepEqual(state(), [["Type a 4-digit PIN."], true], "not without your lock PIN");
  await sheet.submit();
  assert.deepEqual(calls, []);
  await sheet.type(YOURS, "4821");
  await sheet.type(AGAIN, "");
  assert.deepEqual(state(), [["Type the PIN again."], true]);
  await sheet.type(AGAIN, "7306");
  assert.deepEqual(state(), [["The two PINs do not match."], true]);
  await sheet.type(AGAIN, "7305");
  assert.deepEqual(state(), [[], false]);
  await sheet.submit();
  assert.deepEqual(calls, [["4821", "7305"], "done"]);
});

test("Remove: the question, your lock PIN and a Remove that asks for it; done closes it", async () => {
  const calls = [];
  const sheet = open("RemoveLockPin", sheetProps({ onDone() { calls.push("done"); }, remove: async (pin) => { calls.push(pin); return { status: "ok" }; } }));
  await sheet.settle();
  assert.equal(sheet.title(), "Remove the lock PIN? You will not be able to lock this phone.");
  assert.equal(sheet.label(YOURS), "Your lock PIN");
  assert.deepEqual([sheet.reason(), sheet.button("Remove lock PIN").props.disabled], [["Type a 4-digit PIN."], true]);
  await sheet.submit();
  assert.deepEqual(calls, []);
  await sheet.type(YOURS, "4821");
  await sheet.submit();
  assert.deepEqual(calls, ["4821", "done"]);
});

for (const [name, action, label] of [["ChangeLockPin", "change", "Save PIN"], ["RemoveLockPin", "remove", "Remove lock PIN"]]) {
  test(`${name}: a wrong PIN is cleared and said; the wait; a failed save says so and keeps what was typed`, async () => {
    let answer = { status: "wrong" };
    let done = 0;
    const run = async () => { if (answer instanceof Error) throw answer; return answer; };
    const sheet = open(name, sheetProps({ onDone() { done += 1; }, [action]: run }));
    const fill = async () => {
      await sheet.type(YOURS, "1111");
      if (action === "change") { await sheet.type(PIN, "7305"); await sheet.type(AGAIN, "7305"); }
      await sheet.submit();
    };
    await fill();
    assert.deepEqual([sheet.errors(), sheet.input(YOURS).props.value, sheet.button(label).props.disabled], [["That PIN is not right. Try again."], "", true]);
    assert.equal(sheet.input(YOURS).props["aria-describedby"], "owner-lock-wrong");
    answer = new Error("no storage");
    const warn = console.warn;
    console.warn = () => {};
    await fill();
    console.warn = warn;
    assert.deepEqual([sheet.errors(), sheet.input(YOURS).props.value], [["This phone could not be changed. Try again."], "1111"]);
    answer = { status: "wait", seconds: 60 };
    await fill();
    assert.deepEqual([sheet.errors(), sheet.input(YOURS).props.disabled, sheet.button(label).props.disabled], [["Too many tries. Wait 1 minute."], true, true]);
    assert.equal(done, 0);
    sheet.close();
  });
}

test("Set: more than 4 digits are cut, letters are not taken", async () => {
  const sheet = open("SetLockPin", { onCancel() {}, save: async () => {} });
  await sheet.type(PIN, "48a21999");
  assert.equal(sheet.input(PIN).props.value, "4821");
});

test("Set: Saving… while it saves, when the X waits; a failure says the phone is not locked and keeps the PINs", async () => {
  let fail;
  let cancelled = 0;
  const sheet = open("SetLockPin", { onCancel() { cancelled += 1; }, save: () => new Promise((resolve, reject) => { fail = reject; }) });
  await sheet.type(PIN, "4821");
  await sheet.type(AGAIN, "4821");
  await sheet.submit();
  assert.equal(sheet.button("Saving…").props.disabled, true);
  assert.equal(sheet.x().props.disabled, true);
  const warn = console.warn;
  console.warn = () => {};
  fail(new Error("no storage"));
  await sheet.settle();
  console.warn = warn;
  assert.deepEqual(sheet.errors(), ["The phone could not be locked. Try again."]);
  assert.deepEqual([sheet.input(PIN).props.value, sheet.button("Save and lock").props.disabled], ["4821", false]);
  sheet.x().props.onClick();
  assert.equal(cancelled, 1);
});
