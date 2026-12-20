import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => []);

// rules_global.screen_hierarchy, roll-out batch 10: sheets with fields or lists draw the shared SheetHeader (title left
// in an h2, a 48px Close at the right with an accessible name, no visible word); a choice question (Send another
// reminder?, the WhatsApp choices, Remove this item?) is a shared card title with no Close. Position and size are
// checked in Edge (screenHeaderBatch10Edge).
const noop = () => {};
const byAttr = (tree, name) => [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.[name] !== undefined);

function sheetHeader(tree) {
  const bar = byAttr(tree, "data-sheet-header");
  assert.ok(bar, "the sheet draws the shared SheetHeader");
  const title = [...walk(bar)].find((node) => node.type === "h2");
  const close = [...walk(bar)].find((node) => node.type === "button");
  return { title, close, words: textOf(title).trim() };
}

const profit = { matches: true, counted: [], notCounted: [], typed: null, corrected: 0 };

for (const [file, exportName, props, words] of [
  ["MyMoneyDates", "OtherDatesSheet", { onChoose: noop, onClose: noop }, "Other dates"],
  ["ProfitDetails", "ProfitDetailsSheet", { details: profit, profitPesewas: 500, period: "", hidden: false, onAddCost: noop, onClose: noop }, "Profit details"],
  ["SupplierEditor", "default", { supplier: { id: "s1", name: "Kofi" }, onClose: noop, onSave: noop }, "Edit supplier"],
  ["CustomerContactEditor", "default", { customer: { id: "c1", name: "Ama" }, onClose: noop, onSave: noop }, null]
]) {
  test(`${file}: the sheet title is in the shared SheetHeader, Close has the accessible name Close`, async () => {
    const module = await loadJsx(`src/pos/${file}.jsx`);
    const header = sheetHeader(render({ type: module[exportName], props }).tree);
    if (words) assert.equal(header.words, words);
    assert.ok(header.words.length > 0, "the same words as before");
    assert.equal(header.title.props.id.length > 0, true, "named by it (aria-labelledby)");
    assert.equal(header.close.props["aria-label"], "Close");
    assert.equal(textOf(header.close).trim(), "", "Close shows no word");
  });
}

test("the choice questions are card titles with no Close", async () => {
  for (const [file, exportName, props, id] of [
    ["ReminderCheck", "ReminderAgainSheet", { text: "Hello", onSendAgain: noop, onNotNow: noop }, "reminder-again-title"],
    ["WhatsAppOfflineSheet", "WhatsAppOfflineChoices", { request: { kind: "reminder", title: "Send reminder", text: "Hi" }, onCopy: noop, onOpen: noop, onNotNow: noop }, "whatsapp-offline-title"]
  ]) {
    const module = await loadJsx(`src/pos/${file}.jsx`);
    const tree = render({ type: module[exportName], props }).tree;
    const title = byAttr(tree, "data-card-title");
    assert.ok(title, `${file}: a card title`);
    assert.equal(title.type, "h2");
    assert.equal(title.props.id, id);
    assert.equal(byAttr(tree, "data-sheet-header"), undefined, `${file}: no sheet header, so no new Close`);
    assert.equal([...walk(tree)].some((node) => node.type === "button" && node.props?.["aria-label"] === "Close"), false);
  }
});

test("the sheets that need a database or a route use the shared parts in their source", () => {
  const read = (file) => readFileSync(new URL(`../src/pos/${file}`, import.meta.url), "utf8");
  assert.match(read("CorrectDelivery.jsx"), /<SheetHeader title=\{t\("deliveries\.correctTitle"\)\} titleId="correct-delivery-title"/);
  assert.match(read("SupplierScreens.jsx"), /<SheetHeader title=\{t\("supplier\.payTitle"/);
  assert.match(read("DebtCollection.jsx"), /<SheetHeader title=\{displayName\(data\.name\)\} titleId="pos-correction-title" onClose=\{\(\) => setCorrectionOpen\(false\)\} closeLabel="Close balance correction"/);
  const items = read("ItemScreens.jsx");
  assert.match(items, /<SheetHeader title=\{t\("items\.starterBrowseTitle"\)\} titleId="starter-browse-title"/);
  assert.match(items, /<CardTitle as="h2" id="delete-item-title"/, "Remove this item? is a question: a card title, no Close");
});
