import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { waitFor } from "./helpers/waitFor.js";
import { weightRole } from "./helpers/weights.js";
import { findBack } from "./helpers/screenHeader.js";
import { drawSettings } from "./helpers/settingsPage.js";

// Wiring 47 (polish): Save is grey until the name changes then green; the Shop name field starts with
// the saved name (or shows My shop as a grey placeholder); the Payments and plan and Your records rows
// have a small green icon; Backup and restore has a second line; Done is bold.
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
after(async () => {
  db.close();
  await db.delete();
});
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const nodes = (tree, predicate) => [...walk(tree)].filter(predicate);

async function mountSettings(overrides = {}) {
  const { SettingsProfitTools } = await loadJsx("src/pos/SettingsScreens.jsx");
  const saved = [];
  const view = render({ type: SettingsProfitTools, props: {
    shopName: "My shop", onShopNameChange: (name) => saved.push(name), onBack() {}, onOpenBackup() {}, onOpenMomoSettings() {}, onOpenPlan() {},
    subscriptionEnabled: true, hasActiveSubscription: true, subscriptionExpiry: "2026-12-05T00:00:00.000Z", ...overrides
  } });
  await drawSettings(view);
  return { view, saved };
}
const shopInput = (tree) => nodes(tree, (node) => node.type === "input" && node.props.maxLength === 60)[0];
const saveButton = (tree) => nodes(tree, (node) => node.type === "button" && textOf(node).trim() === "Save")[0];
const type = (view, value) => { shopInput(view.tree).props.onChange({ target: { value } }); view.rerender(); };
const row = (tree, title) => nodes(tree, (node) => node.type === "button" && textOf(node).includes(title)).at(-1);

// ---- Save colour states ------------------------------------------------------------------------

// Soft look run 3 (rules_global.visual_system, point 15b): "grey" is the one disabled grey, #E2E8F0 with #64748B
// text (was slate-200 / slate-500). The rule kept: grey and disabled until the name changes, green after.
const SAVE_GREY = /bg-\[#E2E8F0\]/;

test("47 Save: grey and disabled while the name is unchanged", async () => {
  const { view } = await mountSettings({ shopName: "Ama Stores", savedShopName: "Ama Stores" });
  const save = saveButton(view.tree);
  assert.equal(save.props.disabled, true);
  assert.match(save.props.className, SAVE_GREY);
  assert.match(save.props.className, /text-\[#64748B\]/);
  assert.doesNotMatch(save.props.className, /03543F|text-white|bg-primary|text-on-primary/);
  type(view, "Ama Stores");
  assert.equal(saveButton(view.tree).props.disabled, true, "typing the same name changes nothing");
  type(view, "  Ama Stores  ");
  assert.equal(saveButton(view.tree).props.disabled, true, "spaces around the same name change nothing");
});

test("47 Save: grey and disabled while the name is empty", async () => {
  const { view } = await mountSettings({ shopName: "Ama Stores", savedShopName: "Ama Stores" });
  for (const empty of ["", "   "]) {
    type(view, empty);
    const save = saveButton(view.tree);
    assert.equal(save.props.disabled, true);
    assert.match(save.props.className, SAVE_GREY);
  }
});

test("47 Save: green (#03543F) with white bold text and tappable as soon as the name changes", async () => {
  const { view } = await mountSettings({ shopName: "Ama Stores", savedShopName: "Ama Stores" });
  type(view, "Ama Stores 2");
  const save = saveButton(view.tree);
  assert.equal(save.props.disabled, false);
  assert.match(save.props.className, /(^|\s)bg-primary-alt(\s|$)/);
  assert.match(save.props.className, /(^|\s)text-on-primary(\s|$)/);
  assert.doesNotMatch(save.props.className, /bg-\[#E2E8F0\]|text-\[#64748B\]/);
  assert.equal(weightRole(save), "button", "the button weight (600) from the class, no global rule overrides it");
  assert.equal(save.props.style, undefined);
});

test("47 Save: grey again after saving, green again on the next change", async () => {
  const { view, saved } = await mountSettings({ shopName: "Ama Stores", savedShopName: "Ama Stores" });
  type(view, "Ama Stores 2");
  await nodes(view.tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  view.rerender();
  assert.deepEqual(saved, ["Ama Stores 2"]);
  assert.equal(saveButton(view.tree).props.disabled, true, "disabled after saving");
  assert.match(saveButton(view.tree).props.className, SAVE_GREY);
  assert.equal(shopInput(view.tree).props.value, "Ama Stores 2", "the field keeps the saved name");
  type(view, "Third name");
  assert.match(saveButton(view.tree).props.className, /(^|\s)bg-primary-alt(\s|$)/);
});

// ---- The Shop name field --------------------------------------------------------------------------

test("47 Shop name: starts with the saved name", async () => {
  const { view } = await mountSettings({ shopName: "Ama Stores", savedShopName: "Ama Stores" });
  assert.equal(shopInput(view.tree).props.value, "Ama Stores");
});

// The rule on 47 wins over field_placeholders (exception, decided 1 Dec 2026; applied 10 Dec 2026): with no
// saved name the grey placeholder is the default My shop, not the shop name example.
test("47 Shop name: with no saved name it shows My shop as the grey placeholder, and typing enables Save", async () => {
  const { view, saved } = await mountSettings({ shopName: "My shop", savedShopName: "" });
  const input = shopInput(view.tree);
  assert.equal(input.props.value, "", "empty, not My shop typed in");
  assert.equal(input.props.placeholder, "My shop");
  assert.equal(input.props["data-field-type"], "shopName");
  assert.notEqual(input.props["data-example-placeholder"], undefined, "grey (#64748B)");
  assert.equal(saveButton(view.tree).props.disabled, true, "nothing to save yet");
  type(view, "Kofi Shop");
  assert.equal(saveButton(view.tree).props.disabled, false);
  await nodes(view.tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(saved, ["Kofi Shop"]);
});

test("47 Shop name: a screen that only passes the header name still starts with it", async () => {
  const { view } = await mountSettings({ shopName: "Old caller" });
  assert.equal(shopInput(view.tree).props.value, "Old caller");
});

test("47 Shop name: PosApp tells Settings what was really saved and keeps it up to date", () => {
  const app = read("src/pos/PosApp.jsx");
  assert.match(app, /savedShopName=\{savedShopName\}/);
  assert.match(app, /onShopNameChange=\{\(name\) => \{ setShopName\(name\); setSavedShopName\(name\); \}\}/);
  assert.match(app, /function getRawSavedShopName\(\)/);
});

// ---- Rows --------------------------------------------------------------------------------------------

test("47 rows: MoMo payments, My plan and Backup and restore each have a small green icon on the left", async () => {
  const { view } = await mountSettings();
  const expected = { "MoMo payments": "smartphone", "My plan": "credit-card", "Backup and restore": "database" };
  for (const [title, icon] of Object.entries(expected)) {
    const button = row(view.tree, title);
    const svgs = nodes(button, (node) => node.type === "svg" && node.props["data-row-arrow"] === undefined);
    assert.equal(svgs.length, 1, `${title} has one icon`);
    // sweep_30b point 43 (23 Dec 2026): a row that opens a screen has the arrow at its right end.
    assert.notEqual([...walk(button)].filter((node) => node.type === "svg").at(-1).props["data-row-arrow"], undefined, `${title}: the arrow`);
    assert.match(svgs[0].props.className ?? "", new RegExp(`lucide-${icon}`), `${title}: ${icon}`);
    assert.equal(svgs[0].props["aria-hidden"], "true");
    const holder = nodes(button, (node) => node.type === "span" && /\btext-on-light-alt\b/.test(node.props.className ?? "") && nodes(node, (child) => child.type === "svg").length === 1)[0];
    assert.ok(holder, `${title}: the icon is green`);
    const labelIndex = textOf(button).indexOf(title);
    assert.ok(labelIndex >= 0);
    // The icon comes first in the row (on the left of the text).
    const order = [...walk(button)].map((node) => (node.type === "svg" ? "icon" : node.props?.id?.endsWith("-title") ? "title" : null)).filter(Boolean);
    assert.deepEqual(order.slice(0, 2), ["icon", "title"], `${title}: icon on the left`);
  }
});

test("47 rows: Backup and restore has the second line Save or restore your records; MoMo keeps Not set up", async () => {
  const { view } = await mountSettings();
  assert.match(textOf(row(view.tree, "Backup and restore")), /Save or restore your records/);
  assert.match(textOf(row(view.tree, "MoMo payments")), /Not set up/);
  assert.match(textOf(row(view.tree, "My plan")), /Active until 05\/12\/2026/);
  const plain = await mountSettings({ subscriptionEnabled: false });
  assert.equal(row(plain.view.tree, "My plan"), undefined);
});

test("47 rows: the shop and preference rows have no icons", async () => {
  const { view } = await mountSettings();
  const found = () => nodes(view.tree, (node) => node.type === "label" && /Show estimated profit/.test(textOf(node)));
  // The row is drawn once the switch's saved value is read.
  flushEffects(view);
  await waitFor(() => { view.rerender(); return found().length > 0; }, "the profit row");
  const preferences = found();
  assert.equal(preferences.length, 1, "one preference row");
  for (const label of preferences) assert.equal(nodes(label, (node) => node.type === "svg").length, 0);
});

// ---- Done ----------------------------------------------------------------------------------------------

test("47 Done: the button weight from the shared primary button; Back is the shared PosBackButton", async () => {
  const { view } = await mountSettings();
  const done = nodes(view.tree, (node) => node.type === "button" && textOf(node).trim() === "Done").at(-1);
  assert.equal(weightRole(done), "button", "type weights: the button role (600) from the shared primary button class");
  assert.equal(done.props.style, undefined);
  const back = findBack(view.tree);
  assert.equal(back.props.style, undefined, "Back is the shared PosBackButton");
  assert.equal(weightRole(back), "button", "Back: the button role");
  const components = read("src/pos/PosComponents.jsx");
  // rules_global.button_system.secondary_component: the exact "other" look (its weight is the button role, checked on the render).
  // Soft look (17 Dec 2026): same size and type; the fill is the one shared tint, never an outline.
  assert.match(components, /OTHER_SHAPE = "[^"]*min-h-\[52px\][^"]*text-\[18px\]/);
  assert.doesNotMatch(components.match(/OTHER_SHAPE = "[^"]*"/)[0], /border-2|bg-white/);
  assert.match(components, /OTHER_BUTTON_CLASS = `\$\{OTHER_SHAPE\} \$\{SECONDARY_TINT\} \$\{SECONDARY_DISABLED\}`/);
  // rules_global.button_system.danger: the same shape, red border and text (red still means danger).
  assert.match(components, /DANGER_BUTTON_CLASS = `\$\{OTHER_SHAPE\} border-2 border-status-red-900 bg-white text-status-red-900/);
  assert.match(components, /danger: DANGER_BUTTON_CLASS/);
  assert.match(components, /export function PosSecondaryButton[\s\S]*?OTHER_BUTTON_CLASS/);
  assert.match(components, /export function PosBackButton/);
  assert.match(components, /export function PosPrimaryButton[\s\S]*?text-lg font-\S+ text-on-primary/);
});
