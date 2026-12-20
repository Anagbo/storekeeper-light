import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => null);

// rules_global.screen_hierarchy, roll-out batch 9: sheets and dialogs. A real sheet draws the shared SheetHeader
// (title left in an h2, a 48px Close at the right with an accessible name, no visible word); a confirmation question
// is a shared card title with no Close. Position and size are checked in Edge (screenHeaderBatch9Edge).
const noop = () => {};
const byAttr = (tree, name) => [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.[name] !== undefined);

function sheetHeader(tree) {
  const bar = byAttr(tree, "data-sheet-header");
  assert.ok(bar, "the sheet draws the shared SheetHeader");
  const title = [...walk(bar)].find((node) => node.type === "h2");
  const close = [...walk(bar)].find((node) => node.type === "button");
  return { title, close, words: textOf(title).trim() };
}

for (const [file, props, words, closeName] of [
  ["ShopSwitcher", { shops: [{ id: "s1", name: "Kejetia shop" }], currentId: "s1", onChoose: noop, onClose: noop }, "Your shops", "Close"],
  ["WhoIsSelling", { sellers: [], onChoose: noop, onClose: noop }, "Who is selling?", "Close"]
]) {
  test(`${file}: "${words}" is in the shared SheetHeader, Close has the accessible name ${closeName}`, async () => {
    const { default: Sheet } = await loadJsx(`src/pos/${file}.jsx`);
    const header = sheetHeader(render({ type: Sheet, props }).tree);
    assert.equal(header.words, words);
    assert.equal(header.title.props.id.length > 0, true, "named by it (aria-labelledby)");
    assert.equal(header.close.props["aria-label"], closeName);
    assert.equal(textOf(header.close).trim(), "", "Close shows no word");
  });
}

test("This sale: the shared SheetHeader, Close by its accessible name", async () => {
  const { default: SaleSheet } = await loadJsx("src/pos/SaleSheet.jsx");
  const header = sheetHeader(render({ type: SaleSheet, props: { cart: [], error: "", onUpdateCart: noop, onQuantity: noop, onClose: noop } }).tree);
  assert.equal(header.words, "This sale");
  assert.equal(header.close.props["aria-label"], "Close");
  assert.equal(header.close.props["data-close-sale-sheet"], "");
});

test("the confirmation questions are card titles with no Close", async () => {
  for (const [file, props, id] of [
    ["LeaveDraftDialog", { amountPesewas: 500, onStay: noop, onLeave: noop }, "leave-draft-question"],
    ["SignOutDialog", { onStay: noop, onSignedOut: noop }, "sign-out-title"]
  ]) {
    const { default: Dialog } = await loadJsx(`src/pos/${file}.jsx`);
    const tree = render({ type: Dialog, props }).tree;
    const title = byAttr(tree, "data-card-title");
    assert.ok(title, `${file}: a card title`);
    assert.equal(title.type, "h2");
    assert.equal(title.props.id, id);
    assert.equal(byAttr(tree, "data-sheet-header"), undefined, `${file}: no sheet header, so no new Close`);
    assert.equal([...walk(tree)].some((node) => node.type === "button" && node.props?.["aria-label"] === "Close"), false);
  }
});
