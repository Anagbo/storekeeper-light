import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => []);

// rules_global.screen_hierarchy, roll-out batch 11: the Collect sheet and the four phone-lock sheets draw the shared
// SheetHeader (title left in an h2, a 48px Close with an accessible name, no visible word); the old-records question
// and the plan limit notice use the shared card title (no new Close: the question must be answered); the access-lost
// screen uses the shared ScreenHeader with no Back. Position and size are checked in Edge (screenHeaderBatch11Edge).
const noop = () => {};
const read = (file) => readFileSync(new URL(`../src/pos/${file}`, import.meta.url), "utf8");
const byAttr = (tree, name) => [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.[name] !== undefined);

function sheetHeader(tree) {
  const bar = byAttr(tree, "data-sheet-header");
  assert.ok(bar, "the sheet draws the shared SheetHeader");
  const title = [...walk(bar)].find((node) => node.type === "h2");
  const close = [...walk(bar)].find((node) => node.type === "button");
  return { title, close, words: textOf(title).trim() };
}

for (const [exportName, props, words] of [
  ["SetLockPin", { onCancel: noop }, "Set your lock PIN"],
  ["UnlockPhone", { onCancel: noop, onUnlocked: noop, onForgot: noop }, null],
  ["ChangeLockPin", { onCancel: noop, onDone: noop }, null],
  ["RemoveLockPin", { onCancel: noop, onDone: noop }, null]
]) {
  test(`${exportName}: the title is in the shared SheetHeader, Close has the accessible name Close`, async () => {
    const module = await loadJsx(["ChangeLockPin", "RemoveLockPin"].includes(exportName) ? "src/pos/LockPinSettings.jsx" : "src/pos/OwnerLock.jsx");
    const header = sheetHeader(render({ type: module[exportName], props }).tree);
    if (words) assert.equal(header.words, words);
    assert.ok(header.words.length > 0, "the same words as before");
    assert.equal(header.title.props.id, "owner-lock-title", "named by it (aria-labelledby)");
    assert.equal(header.close.props["aria-label"], "Close");
    assert.equal(textOf(header.close).trim(), "", "Close shows no word");
  });
}

test("the old-records question is a card title with no Close", async () => {
  const module = await loadJsx("src/pos/LocalRecordsQuestion.jsx");
  const tree = render({ type: module.LocalRecordsQuestionDialog, props: { question: { counts: { items: 2 } } } }).tree;
  const title = byAttr(tree, "data-card-title");
  assert.ok(title, "a card title");
  assert.equal(title.type, "h2");
  assert.equal(title.props.id, "local-records-title");
  assert.equal(byAttr(tree, "data-sheet-header"), undefined, "no sheet header, so no new Close");
  assert.equal([...walk(tree)].some((node) => node.type === "button" && node.props?.["aria-label"] === "Close"), false);
});

test("the plan limit notice title is the shared card title", async () => {
  const module = await loadJsx("src/pos/PlanLimitNotice.jsx");
  const tree = render({ type: module.default, props: { line: "Upgrade to add more." } }).tree;
  const title = byAttr(tree, "data-card-title");
  assert.ok(title, "a card title");
  assert.ok(textOf(title).trim().length > 0, "the same words as before");
});

test("the Collect sheet and the access-lost screen use the shared parts in their source", () => {
  assert.match(read("DebtCollection.jsx"), /<SheetHeader title=\{t\("collect\.from", \{ name: displayName\(debt\.customerName\) \}\)\} titleId="collect-title" onClose=\{onClose\} closeLabel=\{t\("collect\.close"\)\}/);
  const lost = read("AccessLost.jsx");
  assert.match(lost, /<ScreenHeader title=\{title\}/);
  assert.doesNotMatch(lost, /onBack/, "no Back: the person must choose a button");
});
