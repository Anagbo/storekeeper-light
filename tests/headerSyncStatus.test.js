import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { hasRole } from "./helpers/themeColours.js";

// Sign-in item 5: the header sync status (rules_global.sync_status): the chip with an icon next to the shop name on the
// phone header (31 Dec 2026), and the full words with the same icon at the bottom of the sidebar or rail.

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
const having = (tree, attribute) => [...walk(tree.tree)].find((node) => node.props?.[attribute] !== undefined);
const chipOf = (tree) => having(tree, "data-sync-chip");
const markOf = (node) => [...walk(node)].find((item) => item.props?.["data-sync-icon"] !== undefined)?.props["data-sync-icon"];
const pillOf = (tree) => having(tree, "data-chip-look");

// state: [look, what is drawn beside the icon, the accessible name]
const STATES = [
  [{ kind: "saved", count: 0 }, "saved", "", "Saved ✓"],
  [{ kind: "device", count: 0 }, "calm", "", "Saved on this device"],
  [{ kind: "syncing", count: 0 }, "calm", "", "Syncing…"],
  [{ kind: "waiting", count: 3 }, "amber", "(3)", "Waiting to sync (3)"],
  [{ kind: "notSent", count: 2 }, "amber", "(2)", "Not sent (2)"],
  [{ kind: "signIn", count: 0 }, "amber", "Sign in", "Sign in to sync"]
];

test("phone header: every state is its own icon; only the amber ones add the number or Sign in; the name is the full wording", () => {
  for (const [sync, look, shown, name] of STATES) {
    const { tree } = header(sync);
    const pill = pillOf(tree);
    assert.equal(markOf(pill), sync.kind, `${sync.kind}: its icon`);
    assert.equal(pill.props["data-chip-look"], look, sync.kind);
    assert.equal(textOf(pill), shown, `${sync.kind}: beside the icon`);
    assert.match(pill.props.className, /\bh-10\b.*whitespace-nowrap/, `${sync.kind}: 40px, one line`);
    assert.doesNotMatch(pill.props.className, /rose|red|status-error/, "a notice, never red");
    assert.equal(/green/.test(pill.props.className), sync.kind === "saved", `${sync.kind}: green only when saved`);
    assert.equal(hasRole(pill, "border-status-amber"), look === "amber", sync.kind);
    if (sync.kind === "syncing") {
      const line = having(tree, "data-syncing");
      assert.equal(textOf(line), name);
      assert.equal(line.props.role, "status");
    } else {
      assert.equal(chipOf(tree).props["aria-label"], name);
      assert.match(chipOf(tree).props.className, /\bh-12\b.*\bshrink-0\b/, "a 48px target that the shop name gives way to");
    }
    assert.equal(having(tree, "data-sync-strip"), undefined, `${sync.kind}: no strip`);
    assert.match(having(tree, "data-header-shop").props.className, /min-w-12.*truncate/);
  }
});

test("green is never drawn while records are unsent, whatever the state says", () => {
  const states = ["idle", "syncing", "waiting", "offline", "signedOut", undefined];
  for (const state of states) for (const online of [true, false]) for (const syncingLong of [true, false]) for (const connected of [true, false]) for (const [pending, rejected] of [[1, 0], [0, 1], [4, 2]]) {
    const sync = view.headerSyncKind({ status: { state, pending, rejected }, connected, online, syncingLong });
    const pill = pillOf(header(sync).tree);
    assert.notEqual(pill?.props["data-chip-look"], "saved", JSON.stringify({ state, online, syncingLong, connected, pending, rejected }));
  }
  for (const sync of [null, { kind: "offline", count: 0 }]) assert.equal(pillOf(header(sync).tree).props["data-chip-look"], "calm", "an unknown state is grey");
});

test("phone header: Not sent opens 79 and Sign in to sync opens 74; Waiting and the calm states show their explanation", () => {
  for (const target of ["notSent", "signIn"]) {
    const { tree, opened } = header({ kind: target, count: 1 });
    chipOf(tree).props.onClick();
    assert.deepEqual(opened, [target]);
  }
  for (const [target, words] of [["waiting", /These records are saved on this phone\. They are sent when the connection is back\./], ["saved", /Everything is saved online\./], ["device", /You are online\. Everything is saved on this phone\./]]) {
    const { tree, opened } = header({ kind: target, count: 3 });
    chipOf(tree).props.onClick();
    tree.rerender();
    assert.deepEqual(opened, []);
    assert.match(textOf(tree.tree), words);
  }
});

test("sidebar and rail: the full words with the same icon; the rail keeps them as the name", () => {
  const opened = [];
  const sideNav = (mode, sync) => render({ type: PosSideNav, props: { mode, current: "Home", onNavigate() {}, sync, onSyncChip: (target) => opened.push(target) } });
  for (const [sync, look, , name] of STATES) {
    const sidebar = sideNav("sidebar", sync);
    const rail = sideNav("rail", sync);
    if (look === "amber") {
      assert.equal(textOf(chipOf(sidebar)), name);
      assert.equal(chipOf(rail).props["aria-label"], name);
      assert.match(chipOf(rail).props.className, /h-12 w-12/);
      for (const tree of [sidebar, rail]) assert.equal(markOf(chipOf(tree)), sync.kind);
    } else if (sync.kind === "syncing") {
      for (const tree of [sidebar, rail]) {
        assert.equal(textOf(having(tree, "data-syncing")), name);
        assert.equal(markOf(having(tree, "data-syncing")), "syncing");
      }
    } else {
      for (const tree of [sidebar, rail]) {
        const line = [...walk(tree.tree)].find((node) => node.props?.["aria-label"] === `Online · ${name}`);
        assert.ok(line, `${sync.kind}: the words are the name`);
        assert.equal(markOf(line), sync.kind);
        assert.equal(/green/.test(JSON.stringify([...walk(line)].map((node) => [node.props?.className]))), sync.kind === "saved");
      }
    }
  }
  chipOf(sideNav("sidebar", { kind: "notSent", count: 2 })).props.onClick();
  assert.deepEqual(opened, ["notSent"]);
});
