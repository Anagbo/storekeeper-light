import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// wide_layout.screens "39, 40, 41 Items" (D8): on wide the Items page is a list with detail on the 39 route.

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});
// A save changes the database: the live queries read it again.
const refresh = () => { liveResults = new Map(); };

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  refresh();
  await Promise.all([db.products, db.transactions, db.settings].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Sugar", pricePesewas: 800 });
});

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const find = (app, attr) => nodes(app.view.tree).find((node) => node.props[attr] !== undefined) ?? null;

async function openItems(width) {
  const app = await openPosApp({ width });
  after(() => app.restoreConsole());
  await app.side("MyItems");
  assert.equal(app.route, "MyItems");
  return app;
}

// rules_global.items_page point 1 (24 Dec 2026): it opened with nothing selected and a hint in the pane.
const search = async (app, value) => {
  nodes(app.view.tree).find((node) => node.props.thing === "item").props.onChange({ target: { value } });
  await app.settle();
};
const marked = (app) => nodes(app.view.tree).filter((node) => typeof node.type === "string" && node.props["data-item-row"] !== undefined && node.props["aria-current"]).length;
test("D8 first opening (768, 1280): the first item of the list is open and marked", async () => {
  for (const width of [768, 1280]) {
    const app = await openItems(width);
    const bread = (await db.products.toArray()).find((item) => item.name === "Bread");
    assert.equal(paneTitle(app), "Edit item · Bread", `${width}: Bread is open`);
    assert.equal(app.params.itemsSelected, bread.id, `${width}: and it is the chosen one`);
    assert.equal(marked(app), 1, `${width}: its row is marked`);
  }
});

test("D8 the pane follows the list as shown, and the open item stays while it is in it", async () => {
  const app = await openItems(1280);
  await search(app, "sug");
  assert.equal(paneTitle(app), "Edit item · Sugar", "the first item that matches");
  await search(app, "");
  assert.equal(paneTitle(app), "Edit item · Sugar", "still in the list, so still open");
  await search(app, "zzz");
  assert.equal(textOf(find(app, "data-items-detail")).trim(), "", "no match: an empty pane, no hint");
  assert.match(textOf(find(app, "data-items-list")), /No items match that search\./);
  await search(app, "");
  assert.equal(paneTitle(app), "Edit item · Sugar", "back as it was");

  // Typed values are never replaced without the question: a search leaves them, a row asks.
  await typeName(app, "Sugar cubes");
  await search(app, "bread");
  assert.equal(paneTitle(app), "Edit item · Sugar");
  assert.equal(nameField(app).props.value, "Sugar cubes");
  await app.tap(/^Bread/);
  assert.ok(leaveQuestion(app), "the row asks");
  await app.tap("Leave");
  assert.equal(paneTitle(app), "Edit item · Bread");
});

test("D8 Cancel: off until a field changes, then every field has its saved value again", async () => {
  const app = await openItems(1280);
  const cancel = () => nodes(app.view.tree).find((node) => node.type === "button" && node.props["data-cancel-item"] !== undefined);
  assert.equal(textOf(cancel()), "Cancel");
  assert.equal(cancel().props.disabled, true, "nothing changed");
  await typeName(app, "");
  nodes(app.view.tree).find((node) => node.props.label === "Selling price for one" && typeof node.props.onValue === "function").props.onValue("9.50");
  await app.settle();
  // Not save(): that reads the database again, which draws the form anew.
  await find(app, "data-items-pane").props.onSubmit({ preventDefault() {} });
  await app.settle();
  assert.ok(nodes(app.view.tree).some((node) => node.props.role === "alert"), "a name is needed");
  assert.equal(cancel().props.disabled, false, "changed");
  await app.tap("Cancel");
  assert.equal(nameField(app).props.value, "Bread");
  assert.equal(nodes(app.view.tree).find((node) => node.props.label === "Selling price for one" && typeof node.props.onValue === "function").props.value, "5.00");
  assert.equal(nodes(app.view.tree).some((node) => node.props.role === "alert"), false, "and no message");
  assert.equal(cancel().props.disabled, true);
  await app.tap(/^Sugar/);
  assert.equal(leaveQuestion(app), null, "nothing left to lose");
});

// rules_global.items_page point 6 (24 Dec 2026): New item had only Save.
test("D8 New item: Cancel is always active and goes back to the item open before, or the first of the list as shown", async () => {
  const app = await openItems(1280);
  const cancel = () => nodes(app.view.tree).find((node) => node.type === "button" && node.props["data-cancel-item"] !== undefined);
  await app.tap(/^Sugar/);
  await app.tap(/New item$/);
  assert.equal(textOf(cancel()), "Cancel");
  assert.equal(cancel().props.disabled, false, "active with nothing typed");
  await app.tap("Cancel");
  assert.equal(leaveQuestion(app), null, "nothing typed: no question");
  assert.equal(paneTitle(app), "Edit item · Sugar", "the item that was open before");

  await app.tap(/New item$/);
  await typeName(app, "Rice");
  await app.tap("Cancel");
  assert.ok(leaveQuestion(app), "typed values: the question first");
  await app.tap("Stay");
  assert.equal(nameField(app).props.value, "Rice", "Stay keeps them");
  await app.tap("Cancel");
  await app.tap("Leave");
  assert.equal(paneTitle(app), "Edit item · Sugar");
  assert.equal((await db.products.toArray()).length, 2, "nothing saved");

  await app.tap(/New item$/);
  await search(app, "bread");
  await app.tap("Cancel");
  assert.equal(paneTitle(app), "Edit item · Bread", "Sugar is not in the list any more: the first one shown");
});

test("D8 with no items: + New item opens the form alone, Cancel brings the panel back", async () => {
  await db.products.clear();
  refresh();
  const app = await openItems(1280);
  assert.ok(find(app, "data-items-none"), "the panel");
  assert.equal(find(app, "data-items-columns"), null);
  await app.tap(/New item$/);
  assert.equal(paneTitle(app), "New item");
  assert.equal(find(app, "data-items-list"), null, "no list and no Find item beside it");
  await app.tap("Cancel");
  assert.ok(find(app, "data-items-none"), "the panel again");
  await app.tap(/New item$/);
  await typeName(app, "Rice");
  await save(app);
  assert.equal(paneTitle(app), "Edit item · Rice");
  assert.ok(rowFor(app, "Rice"), "now the list is there");
});

test("D8 phone is unchanged: 39 is its own page with the rows and no pane", async () => {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await app.menuRow("Items");
  assert.equal(app.route, "MyItems");
  assert.equal(find(app, "data-items-detail"), null);
  await app.tap(/Add from starter list$/);
  assert.equal(app.route, "YourStarterList", "the starter list is its own page on the phone");
  await app.tap("Back");
  await app.tap(/^Sugar/);
  assert.equal(app.route, "EditItem");
});

const nameField = (app) => nodes(app.view.tree).find((node) => node.type === "input" && node.props.maxLength === "80") ?? null;
const leaveQuestion = (app) => nodes(app.view.tree).find((node) => node.props.role === "alertdialog" && node.props["aria-labelledby"] === "leave-draft-question") ?? null;
const paneTitle = (app) => textOf(nodes(app.view.tree).find((node) => node.props.id === "item-pane-title") ?? { props: {} }).trim();
const savedLine = (app) => textOf(find(app, "data-items-saved") ?? { props: {} }).trim();
const rowFor = (app, name) => nodes(app.view.tree).find((node) => node.props["data-item-row"] !== undefined && textOf(node).startsWith(name));
async function typeName(app, value) {
  nameField(app).props.onChange({ target: { value } });
  await app.settle();
}
async function save(app) {
  const form = find(app, "data-items-pane");
  await form.props.onSubmit({ preventDefault() {} });
  await app.settle();
  refresh();
  await app.settle();
}

test("D8 unsaved changes: an unchanged pane just switches; changed values ask the leave question first", async () => {
  const app = await openItems(1280);
  await app.tap(/^Bread/);
  assert.equal(paneTitle(app), "Edit item · Bread");
  await app.tap(/^Sugar/);
  assert.equal(leaveQuestion(app), null, "nothing changed: no question");
  assert.equal(paneTitle(app), "Edit item · Sugar", "switched straight away");

  // Typed and typed back to the saved value: not a change.
  await typeName(app, "Sugar cubes");
  await typeName(app, "Sugar");
  await app.tap(/^Bread/);
  assert.equal(leaveQuestion(app), null, "back to the saved value: no question");
  assert.equal(paneTitle(app), "Edit item · Bread");

  await typeName(app, "Brown bread");
  await app.tap(/^Sugar/);
  const question = leaveQuestion(app);
  assert.ok(question, "changed: the leave question");
  assert.equal(question.props["data-wide-dialog"], "", "as a WideDialog");
  assert.match(textOf(question), /not saved/);
  await app.tap("Stay");
  assert.equal(leaveQuestion(app), null);
  assert.equal(paneTitle(app), "Edit item · Bread", "Stay keeps the pane");
  assert.equal(nameField(app).props.value, "Brown bread", "and the typed value");

  await app.tap(/New item$/);
  assert.ok(leaveQuestion(app), "New item asks too");
  await app.tap("Leave");
  assert.equal(app.params.itemsSelected, "new");
  assert.equal(paneTitle(app), "New item");
  assert.equal((await db.products.toArray()).find((item) => item.name === "Brown bread"), undefined, "Leave saves nothing");

  // Another page from the sidebar.
  await typeName(app, "Rice");
  await app.side("Home");
  assert.equal(app.route, "MyItems", "the sidebar asks first");
  assert.ok(leaveQuestion(app));
  await app.tap("Leave");
  app.expectAtHome();
});

test("D8 unchanged pane: the sidebar just goes", async () => {
  const app = await openItems(768);
  await app.tap(/^Bread/);
  await app.side("Home");
  app.expectAtHome();
});

test("D8 Save: the saved row stays selected with the new price, and the pane shows the quiet Saved line", async () => {
  const app = await openItems(1280);
  await app.tap(/^Sugar/);
  assert.equal(savedLine(app), "", "no Saved line before Save");
  // The Price money field (MoneyField, rules_global.money_fields).
  const price = nodes(app.view.tree).find((node) => node.props.label === "Selling price for one" && typeof node.props.onValue === "function");
  price.props.onValue("9.50");
  await app.settle();
  await save(app);
  assert.equal(app.route, "MyItems");
  const sugar = (await db.products.toArray()).find((item) => item.name === "Sugar");
  assert.equal(sugar.defaultPricePesewas, 950);
  assert.equal(app.params.itemsSelected, sugar.id, "still selected");
  assert.equal(rowFor(app, "Sugar").props["aria-current"], "true");
  assert.match(textOf(rowFor(app, "Sugar")), /(?<!GH)₵9\.50/, "the row shows the new price");
  assert.equal(savedLine(app), "Saved");
  assert.equal(nodes(app.view.tree).some((node) => /toast/i.test(String(node.props.className ?? ""))), false, "no toast");
  await app.tap(/^Bread/);
  assert.equal(leaveQuestion(app), null, "saved: nothing to lose");

  // A new item becomes its own Edit item, selected, with Saved.
  await app.tap(/New item$/);
  await typeName(app, "Rice");
  await save(app);
  const rice = (await db.products.toArray()).find((item) => item.name === "Rice");
  assert.ok(rice, "Rice saved");
  assert.equal(app.params.itemsSelected, rice.id);
  assert.equal(paneTitle(app), "Edit item · Rice");
  assert.equal(savedLine(app), "Saved");
  assert.equal(rowFor(app, "Rice").props["aria-current"], "true");
  await typeName(app, "Rice 5kg");
  assert.equal(savedLine(app), "", "typing again hides Saved");
});

test("D8 Add from starter list: a WideDialog over the same page; Close closes it and an unsaved edit in the pane stays", async () => {
  const app = await openItems(1280);
  await app.tap(/^Bread/);
  await typeName(app, "Brown bread");
  await app.tap(/Add from starter list$/);
  assert.equal(app.route, "MyItems", "no new page");
  const dialog = nodes(app.view.tree).find((node) => node.props["data-wide-dialog"] !== undefined && node.props["aria-labelledby"] === "starter-browse-title");
  assert.ok(dialog, "the starter list is a WideDialog");
  assert.equal(leaveQuestion(app), null, "no leave question: the page stays");
  assert.ok(nodes(app.view.tree).find((node) => node.props.inert && node.props["data-items-columns"] !== undefined), "the page behind is inert");
  await app.tap("Close");
  assert.equal(nodes(app.view.tree).find((node) => node.props["aria-labelledby"] === "starter-browse-title"), undefined, "closed");
  assert.equal(nameField(app).props.value, "Brown bread", "the edit is still there");
});

test("D8 Delete item: 42 returns focus to the item's row (the page heading when the row is gone)", async () => {
  const app = await openItems(768);
  await app.tap(/^Sugar/);
  const sugarId = app.params.itemsSelected;
  await app.tap("Delete item");
  const shell = nodes(app.view.tree).find((node) => node.type?.name === "WideDialog");
  assert.equal(shell.props.returnFocus, `[data-item-row="${sugarId}"]`, "focus goes back to the Sugar row");
  const { returnFocusTarget } = await import("../src/pos/dialogFocus.js");
  const heading = { tagName: "H1", isConnected: true, focus() {}, closest: () => null };
  const row = { tagName: "BUTTON", isConnected: true, focus() {}, closest: () => null };
  const doc = (rows) => ({ querySelectorAll: (selector) => (selector === shell.props.returnFocus ? rows : selector.includes("h1") ? [heading] : []) });
  assert.equal(returnFocusTarget({ opener: null, selector: shell.props.returnFocus, doc: doc([row]) }), row, "Keep: the row");
  assert.equal(returnFocusTarget({ opener: null, selector: shell.props.returnFocus, doc: doc([]) }), heading, "deleted: the heading");
});

const pressKey = (key) => { for (const listener of [...(window.__listeners.keydown ?? [])]) listener({ key, target: null, preventDefault() {}, stopPropagation() {} }); };

test("D8 keyboard: Enter in a text field does not save; Escape closes the leave question (Stay) and the starter list", async () => {
  const app = await openItems(1280);
  await app.tap(/^Bread/);
  await typeName(app, "Brown bread");
  const form = find(app, "data-items-pane");
  let prevented = 0;
  const input = { matches: (selector) => /input/.test(selector) };
  form.props.onKeyDown({ key: "Enter", target: input, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1, "Enter in Item name or Price is stopped (no submit)");
  const button = { matches: () => false };
  form.props.onKeyDown({ key: "Enter", target: button, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1, "Enter on a focused button keeps its normal press");
  await app.settle();
  assert.equal((await db.products.toArray()).find((item) => item.name === "Brown bread"), undefined, "nothing saved");

  await app.tap(/^Sugar/);
  assert.ok(leaveQuestion(app));
  pressKey("Escape");
  await app.settle();
  assert.equal(leaveQuestion(app), null, "Escape is Stay");
  assert.equal(paneTitle(app), "Edit item · Bread");
  assert.equal(nameField(app).props.value, "Brown bread");

  await app.tap("Add from starter list");
  pressKey("Escape");
  await app.settle();
  assert.equal(nodes(app.view.tree).find((node) => node.props["aria-labelledby"] === "starter-browse-title"), undefined, "Escape closes the starter list");
  assert.equal(nameField(app).props.value, "Brown bread");
});
