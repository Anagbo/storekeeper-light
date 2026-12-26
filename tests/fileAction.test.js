import assert from "node:assert/strict";
import { afterEach, before, beforeEach, mock, test } from "node:test";
import { shareInvoice } from "../src/pos/invoice/shareInvoice.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.file_action_feedback point 2: the spinner, then the tick, of every button that makes a file. Two buttons
// that share the hook, as Excel and CSV do; the clock is a fake one. The look of it is in invoiceEdge.test.js.
let m;
before(async () => { m = await loadJsx("src/pos/FileActionButton.jsx"); });
beforeEach(() => { mock.timers.enable({ apis: ["setTimeout"] }); });
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

const settle = () => new Promise((resolve) => setImmediate(resolve));
const pass = async (ms) => { await settle(); mock.timers.tick(ms); await settle(); };

function sheet(work) {
  const failures = [];
  function Host() {
    const file = m.useFileAction();
    const tap = (key) => () => file.run(key, work).catch((error) => failures.push(error.message));
    return ["one", "two"].map((key) => ({ type: m.FileActionButton, props: { phase: file.phaseOf(key), "data-key": key, disabled: file.busy, onClick: tap(key), children: key } }));
  }
  const view = render({ type: Host, props: {} });
  const button = (key) => [...walk(view.rerender().tree)].find((node) => node.type === "button" && node.props["data-key"] === key);
  const icon = (node) => [...walk(node)].find((child) => child.type === "svg")?.props.className ?? "";
  const look = (key) => {
    const node = button(key);
    const slot = [...walk(node)].find((child) => child.props?.["data-file-slot"] !== undefined);
    assert.equal(slot.props["aria-hidden"], "true");
    assert.equal(textOf(node), key, "the label never changes");
    return { phase: node.props["data-file-phase"], disabled: node.props.disabled, busy: node.props["aria-busy"], spins: /motion-safe:animate-spin/.test(icon(node)), icon: Boolean(icon(node)) };
  };
  return { tap: (key) => button(key).props.onClick(), look, failures };
}
const IDLE = { phase: "idle", disabled: false, busy: undefined, spins: false, icon: false };
const WAITS = { ...IDLE, disabled: true };
const BUSY = { phase: "busy", disabled: true, busy: true, spins: true, icon: true };
const DONE = { phase: "done", disabled: false, busy: undefined, spins: false, icon: true };

test("a quick file: busy for 400 ms with the other button disabled, the tick for 2 seconds, then as before", async () => {
  const { tap, look } = sheet(async () => {});
  assert.deepEqual([look("one"), look("two")], [IDLE, IDLE]);
  void tap("one");
  assert.deepEqual([look("one"), look("two")], [BUSY, WAITS]);
  await pass(399);
  assert.deepEqual(look("one"), BUSY);
  await pass(1);
  assert.deepEqual([look("one"), look("two")], [DONE, IDLE]);
  await pass(1999);
  assert.deepEqual(look("one"), DONE);
  await pass(1);
  assert.deepEqual([look("one"), look("two")], [IDLE, IDLE]);
});

test("a slow file is busy until it is made", async () => {
  let finish;
  const { tap, look } = sheet(() => new Promise((resolve) => { finish = resolve; }));
  void tap("one");
  await pass(5000);
  assert.deepEqual(look("one"), BUSY);
  finish();
  await settle();
  assert.deepEqual(look("one"), DONE);
});

test("the work starts inside the tap, and a second tap while it is busy does nothing", async () => {
  let started = 0;
  const { tap } = sheet(async () => { started += 1; });
  void tap("one");
  assert.equal(started, 1, "nothing is awaited before it");
  void tap("one");
  void tap("two");
  assert.equal(started, 1);
  await pass(400);
  void tap("two");
  assert.equal(started, 2, "the other file, while the tick still shows");
});

test("another file made while the tick shows keeps its own tick for 2 seconds", async () => {
  const { tap, look } = sheet(async () => {});
  void tap("one");
  await pass(400);
  await pass(1500);
  void tap("two");
  assert.deepEqual([look("one"), look("two")], [WAITS, BUSY]);
  await pass(400);
  await pass(1000);
  assert.deepEqual([look("one"), look("two")], [IDLE, DONE]);
});

test("a file that fails: as before, no tick, and the caller hears of it", async () => {
  const { tap, look, failures } = sheet(async () => { throw new Error("test: no file"); });
  void tap("one");
  await pass(399);
  assert.deepEqual([look("one"), failures], [BUSY, []]);
  await pass(1);
  assert.deepEqual([look("one"), look("two"), failures], [IDLE, IDLE, ["test: no file"]]);
});

// The invoice's Share through its real shareInvoice.
const FILE = new File(["%PDF-1.7"], "INV-K7M2-A-0001.pdf", { type: "application/pdf" });
const refusing = (name) => ({ canShare: () => true, share: async () => { throw Object.assign(new Error(name), { name }); } });
async function afterShare(options) {
  const saved = [];
  const shown = sheet(() => shareInvoice(FILE, { save: () => saved.push(FILE.name), ...options }));
  void shown.tap("one");
  assert.deepEqual(shown.look("one"), BUSY);
  await pass(400);
  return [shown.look("one"), saved.length, shown.failures];
}

test("Share: shared, or saved instead, gives the tick", async () => {
  mock.method(console, "error", () => {});
  assert.deepEqual(await afterShare({ nav: { canShare: () => true, share: async () => {} } }), [DONE, 0, []]);
  assert.deepEqual(await afterShare({ nav: {} }), [DONE, 1, []]);
  assert.deepEqual(await afterShare({ nav: refusing("NotAllowedError") }), [DONE, 1, []]);
});

test("Share: a share sheet closed without sharing gives no tick and no error", async () => {
  assert.deepEqual(await afterShare({ nav: refusing("AbortError") }), [IDLE, 0, []]);
});

test("Share: a file that can be neither shared nor saved gives no tick, and the caller hears of it", async () => {
  assert.deepEqual(await afterShare({ nav: {}, save: () => { throw new Error("test: not saved"); } }), [IDLE, 0, ["test: not saved"]]);
});
