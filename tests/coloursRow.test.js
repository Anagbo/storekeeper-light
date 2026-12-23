import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { PALETTES } from "../src/theme/palettes.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 47 Settings, Preferences: the Colours row (rules_global.looks_setting). How it looks and what is drawn on <html> is
// in tests/looksPaletteEdge.test.js; here its states, its words and what is saved.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const NO_LOOKS = ALL.filter((name) => !["choose_palette", "choose_export_look"].includes(name));
const NAMES = ["Green", "Slate", "Light grey", "Mint", "Teal", "Earth", "Charcoal", "Moss"];
const LOCKED_WORDS = "Your plan does not include this.";
const SUBSCRIPTIONS_ON = { VITE_ENABLE_SUBSCRIPTION: "true" };

let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

async function openSettings({ role = "owner", capabilities = ALL, planCapabilities, width, env = {} } = {}) {
  const app = await openAs(m, shopId, role, { width, env });
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, limits: {}, planCapabilities, planId: "any" }, { replace: true });
  await goTo(app, "SettingsProfitTools");
  return app;
}
const nodes = (app) => [...walk(app.view.tree)];
const marked = (app, mark) => nodes(app).filter((node) => typeof node.type === "string" && node.props?.[mark] !== undefined);
const button = (app) => marked(app, "data-palette-dropdown")[0];
const options = (app) => marked(app, "data-palette-option");
const chosen = async () => (await m.shops.getShopRecord()).appPalette ?? null;
async function pick(app, key) {
  button(app).props.onClick();
  await app.settle();
  options(app).find((node) => node.props["data-palette-option"] === key).props.onClick();
  await app.settle();
  reloadQueries();
  return app.settle();
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`${where}: the plan has it: the eight palettes by name, and a pick is saved and shown`, async () => {
    const app = await openSettings({ planCapabilities: ALL, width });
    assert.match(app.text(), /Colours/);
    assert.equal(textOf(button(app)), "Green", "nothing chosen: the build's palette");
    assert.equal(button(app).props.disabled, false);
    assert.equal(button(app).props["aria-labelledby"], "settings-colours-label settings-colours");
    assert.equal(textOf(nodes(app).find((node) => node.props?.id === "settings-colours-hint")), "For every phone of this shop.");
    assert.doesNotMatch(app.text(), new RegExp(LOCKED_WORDS));
    button(app).props.onClick();
    await app.settle();
    assert.deepEqual(options(app).map(textOf), NAMES);
    assert.deepEqual(options(app).map((node) => node.props["data-palette-option"]), Object.keys(PALETTES));
    assert.deepEqual(options(app).filter((node) => node.props["aria-selected"]).map(textOf), ["Green"]);
    button(app).props.onClick();
    await app.settle();
    // The build's own palette, already the one shown: it becomes the shop's choice all the same.
    assert.equal(await chosen(), null);
    await pick(app, "default");
    assert.equal(await chosen(), "default");
    await pick(app, "teal");
    assert.deepEqual([await chosen(), textOf(button(app)), options(app).length], ["teal", "Teal", 0]);
  });

  // The app is compiled without VITE_ENABLE_SUBSCRIPTION here: subscriptions are off.
  test(`${where}: a plan without it, subscriptions off: locked on the palette drawn, with the words and no My plan`, async () => {
    await m.db.shop.update(shopId, { appPalette: "teal" });
    const app = await openSettings({ capabilities: NO_LOOKS, planCapabilities: NO_LOOKS, width });
    assert.deepEqual([textOf(button(app)), button(app).props.disabled], ["Green", true], "the build's palette, not the kept choice");
    assert.equal(button(app).props["aria-describedby"], "settings-colours-hint settings-colours-why", "the hint (wide_v2, 23 Dec 2026), then the reason");
    assert.equal(textOf(nodes(app).find((node) => node.type === "p" && node.props.id === "settings-colours-why")), LOCKED_WORDS);
    assert.equal(marked(app, "data-colours-plan").length, 0, "no My plan button");
    assert.doesNotMatch(app.text(), /My plan/);
    assert.equal(await chosen(), "teal", "the choice is kept");
  });

  test(`${where}: a plan without it, subscriptions on: the words and a My plan button that opens it`, async () => {
    await m.shops.closeShop();
    ({ m, shopId } = await freshShop({ env: SUBSCRIPTIONS_ON }));
    const app = await openSettings({ capabilities: NO_LOOKS, planCapabilities: NO_LOOKS, width, env: SUBSCRIPTIONS_ON });
    assert.equal(button(app).props.disabled, true);
    assert.equal(textOf(nodes(app).find((node) => node.type === "p" && node.props.id === "settings-colours-why")), LOCKED_WORDS);
    const plan = marked(app, "data-colours-plan")[0];
    assert.equal(textOf(plan), "My plan");
    plan.props.onClick();
    await app.settle();
    if (width) assert.equal(app.params.settingsSection, "plan");
    else assert.equal(app.route, "MyPlan");
    assert.ok(nodes(app).some((node) => node.type?.name === "MyPlan"), "My plan is drawn");
    await m.shops.closeShop();
  });

  test(`${where}: no row without a plan answer, or for a salesperson`, async () => {
    const owner = await openSettings({ width });
    assert.match(owner.text(), /Preferences/);
    assert.doesNotMatch(owner.text(), /Colours/, "no list was ever sent");
    const seller = await openSettings({ role: "salesperson", capabilities: undefined, planCapabilities: ALL, width });
    assert.doesNotMatch(seller.text(), /Colours/);
  });
}

test("a choice that is not saved: the row shows the one before, and no message", async () => {
  const app = await openSettings({ planCapabilities: ALL });
  await pick(app, "teal");
  const before = app.text();
  const full = () => { throw new Error("no room"); };
  m.db.shop.hook("updating", full);
  const logged = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  try {
    await pick(app, "earth");
  } finally {
    console.error = logged;
    m.db.shop.hook("updating").unsubscribe(full);
  }
  assert.equal(errors.length, 1);
  assert.deepEqual([await chosen(), textOf(button(app)), app.text()], ["teal", "Teal", before]);
});
