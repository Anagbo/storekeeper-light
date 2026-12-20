import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { hasRole } from "./helpers/themeColours.js";

// Sign-in item 5: the header sync status (rules_global.sync_status), in today's "Saved" spot on the
// phone header and at the bottom of the sidebar or rail.

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
globalThis.navigator ??= { onLine: true };

const view = await loadJsx("src/pos/syncStatusView.js");
const { PosHeader, PosSideNav } = await loadJsx("src/pos/PosComponents.jsx");
const kind = (input) => view.headerSyncKind(input).kind;

test("the six states, and offline as today", () => {
  assert.equal(kind({ status: { state: "signedOut" }, connected: false }), "device", "no account: Saved on this device");
  assert.equal(kind({ status: { state: "idle" }, connected: false }), "device");
  assert.equal(kind({ status: { state: "idle" }, connected: true }), "saved", "synced: Saved ✓");
  assert.equal(kind({ status: { state: "syncing" }, connected: true, syncingLong: false }), "saved", "a short sync shows nothing new");
  assert.equal(kind({ status: { state: "syncing" }, connected: true, syncingLong: true }), "syncing", "after one second: Syncing…");
  assert.deepEqual(view.headerSyncKind({ status: { state: "waiting", pending: 3 }, connected: true }), { kind: "waiting", count: 3 });
  assert.deepEqual(view.headerSyncKind({ status: { state: "idle", rejected: 2 }, connected: true }), { kind: "notSent", count: 2 });
  assert.equal(kind({ status: { state: "signedOut" }, connected: true }), "signIn", "session ended: Sign in to sync");
  assert.equal(kind({ status: { state: "offline" }, connected: true, online: false }), "offline");
  assert.equal(kind({ status: { state: "signedOut", rejected: 1 }, connected: true }), "notSent", "a refusal is shown first");
});

test("chip words and where they go: Not sent opens 79, Sign in to sync opens 74, Waiting explains in place", () => {
  assert.equal(view.syncChipLabel({ kind: "notSent", count: 2 }), "Not sent (2)");
  assert.equal(view.syncChipLabel({ kind: "waiting", count: 3 }), "Waiting to sync (3)");
  assert.equal(view.syncChipLabel({ kind: "signIn" }), "Sign in to sync");
  assert.equal(view.syncChipRoute("notSent"), "NotSent");
  assert.equal(view.syncChipRoute("signIn"), "SignIn");
  assert.equal(view.syncChipRoute("waiting"), "");
});

function header(sync, extra = {}) {
  const opened = [];
  const tree = render({ type: PosHeader, props: { shopName: "Ama’s Provision Store and Cold Drinks", statusLabel: "", onMenu() {}, sync, onSyncChip: (target) => opened.push(target), ...extra } });
  return { tree, opened };
}
const chipOf = (tree) => [...walk(tree.tree)].find((node) => node.props?.["data-sync-chip"] !== undefined);
const shopOf = (tree) => [...walk(tree.tree)].find((node) => node.props?.["data-header-shop"] !== undefined);

test("phone header: the chip words are on a 28px strip under the header, amber, never red; the header keeps a shape and the shop name", () => {
  for (const [sync, label] of [[{ kind: "notSent", count: 2 }, "Not sent (2)"], [{ kind: "waiting", count: 3 }, "Waiting to sync (3)"], [{ kind: "signIn", count: 0 }, "Sign in to sync"]]) {
    const { tree } = header(sync);
    const chip = chipOf(tree);
    assert.equal(textOf(chip), label);
    // layout_v2 point 3: one line, 28px (h-7) or less, full width, ellipsis; a shape in the header (never colour alone).
    assert.match(chip.props.className, /\bh-7\b/);
    assert.match(chip.props.className, /\bw-full\b/);
    assert.ok(hasRole(chip, "border-status-amber"), chip.props.className);
    assert.doesNotMatch(chip.props.className, /rose|red|status-error/);
    assert.ok([...walk(tree.tree)].some((node) => node.props?.["data-sync-shape"] === sync.kind), "the header keeps the shape");
    assert.ok(![...walk(shopOf(tree))].some((node) => textOf(node) === label), "no words beside the shop name");
    assert.match(shopOf(tree).props.className, /min-w-12/);
    assert.match(shopOf(tree).props.className, /truncate/);
  }
});

test("phone header: Not sent opens 79 and Sign in to sync opens 74; Waiting shows its explanation", () => {
  const notSent = header({ kind: "notSent", count: 1 });
  chipOf(notSent.tree).props.onClick();
  assert.deepEqual(notSent.opened, ["notSent"]);
  const signIn = header({ kind: "signIn", count: 0 });
  chipOf(signIn.tree).props.onClick();
  assert.deepEqual(signIn.opened, ["signIn"]);
  const waiting = header({ kind: "waiting", count: 3 });
  chipOf(waiting.tree).props.onClick();
  waiting.tree.rerender();
  assert.deepEqual(waiting.opened, []);
  assert.match(textOf(waiting.tree.tree), /These records are saved on this phone\. They are sent when the connection is back\./);
});

test("phone header: today’s two wordings stay (grey dot Saved on this device, green Saved ✓) and Syncing… is neutral", () => {
  // layout_v2 point 3 (17 Dec 2026): On this device is a calm state, so no strip; the grey square shape is a button
  // whose accessible name holds the words, and a tap shows the full status.
  const device = header({ kind: "device", count: 0 });
  const deviceDot = [...walk(device.tree.tree)].find((node) => node.props?.["data-sync-dot"] === "device");
  assert.ok(deviceDot, "the device shape is a button");
  assert.equal(deviceDot.props["aria-label"], "Saved on this device");
  assert.ok([...walk(deviceDot)].some((node) => node.props?.["data-status-dot"] === "device"), "the grey square shape");
  assert.equal(textOf(deviceDot), "", "no visible words beside the shape");
  const saved = header({ kind: "saved", count: 0 });
  // layout_v2 point 3: all fine is the dot alone; "Saved ✓" is its accessible name, never colour alone for a reader.
  const dot = [...walk(saved.tree.tree)].find((node) => node.props?.["data-sync-dot"] === "saved");
  assert.ok(dot, "the dot");
  assert.equal(textOf(dot), "");
  assert.match(dot.props["aria-label"], /Online/);
  assert.doesNotMatch(textOf(saved.tree.tree), /Saved ✓/);
  const syncing = header({ kind: "syncing", count: 0 });
  const line = [...walk(syncing.tree.tree)].find((node) => node.props?.["data-syncing"] !== undefined);
  assert.equal(textOf(line), "Syncing…");
  assert.match(line.props.className, /text-slate-700/);
});

// layout_v2 point 3 (17 Dec 2026): the calm states get NO strip: all fine, syncing and On this device show only
// the header shape, whose accessible name holds the words. The attention states keep the strip.
const stripOf = (tree) => [...walk(tree.tree)].find((node) => node.props?.["data-sync-strip"] !== undefined);
const nameOf = (node) => node.props?.["aria-label"] || textOf(node);
test("phone header: the calm states (all fine, syncing, On this device) have no strip, a shape and its words as the name", () => {
  const calm = [
    [{ kind: "saved", count: 0 }, (node) => node.props?.["data-sync-dot"] === "saved", /Online/],
    [{ kind: "syncing", count: 0 }, (node) => node.props?.["data-syncing"] !== undefined, /Syncing…/],
    [{ kind: "device", count: 0 }, (node) => node.props?.["data-sync-dot"] === "device", /Saved on this device/]
  ];
  for (const [sync, isShape, words] of calm) {
    const { tree } = header(sync);
    assert.equal(stripOf(tree), undefined, `${sync.kind}: no strip`);
    const shape = [...walk(tree.tree)].find(isShape);
    assert.ok(shape, `${sync.kind}: the header shape`);
    assert.match(nameOf(shape), words, `${sync.kind}: the accessible name holds the words`);
    assert.ok(![...walk(shopOf(tree))].some((node) => words.test(textOf(node))), `${sync.kind}: nothing beside the shop name`);
  }
  for (const sync of [{ kind: "notSent", count: 1 }, { kind: "waiting", count: 2 }, { kind: "signIn", count: 0 }]) {
    assert.ok(stripOf(header(sync).tree), `${sync.kind}: needs attention, so the strip shows`);
  }
});

test("sidebar and rail: the chip sits in the status spot; the rail keeps its words as the name", () => {
  const opened = [];
  const sidebar = render({ type: PosSideNav, props: { mode: "sidebar", current: "Home", onNavigate() {}, sync: { kind: "notSent", count: 2 }, onSyncChip: (target) => opened.push(target) } });
  const chip = chipOf(sidebar);
  assert.equal(textOf(chip), "Not sent (2)");
  chip.props.onClick();
  assert.deepEqual(opened, ["notSent"]);
  const rail = render({ type: PosSideNav, props: { mode: "rail", current: "Home", onNavigate() {}, sync: { kind: "signIn", count: 0 } } });
  const square = chipOf(rail);
  assert.equal(square.props["aria-label"], "Sign in to sync");
  assert.match(square.props.className, /h-12 w-12/);
  const synced = render({ type: PosSideNav, props: { mode: "sidebar", current: "Home", onNavigate() {}, sync: { kind: "saved", count: 0 } } });
  assert.match(textOf(synced.tree), /Saved ✓/);
});
