import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 47 Settings, Preferences: the Excel look row, by the same rules as the Colours row above it (tests/coloursRow.test.js).
// How it looks: tests/exportEdge.test.js.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const without = (...names) => ALL.filter((name) => !names.includes(name));
const NO_LOOKS = without("choose_palette", "choose_export_look");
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
const button = (app) => marked(app, "data-export-look-dropdown")[0];
const options = (app) => marked(app, "data-export-look-option");
const why = (app) => textOf(nodes(app).find((node) => node.type === "p" && node.props.id === "settings-export-look-why"));
const chosen = async () => {
  const { exportLook, appPalette } = await m.shops.getShopRecord();
  return [exportLook ?? null, appPalette ?? null];
};
async function pick(app, key) {
  button(app).props.onClick();
  await app.settle();
  options(app).find((node) => node.props["data-export-look-option"] === key).props.onClick();
  await app.settle();
  reloadQueries();
  return app.settle();
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`${where}: the plan has it: the eight looks by name under Colours, and a pick is saved and shown`, async () => {
    const app = await openSettings({ planCapabilities: ALL, width });
    assert.match(app.text(), /Colours.*Excel look/s);
    assert.deepEqual([textOf(button(app)), button(app).props.disabled], ["Plain", false], "nothing chosen");
    assert.equal(textOf(nodes(app).find((node) => node.props?.id === "settings-export-look-hint")), "The colours of the Excel files you download.");
    assert.equal(button(app).props["aria-labelledby"], "settings-export-look-label settings-export-look");
    button(app).props.onClick();
    await app.settle();
    assert.deepEqual(options(app).map(textOf), ["Green", "Ocean", "Sunset", "Berry", "Slate", "Sand", "Charcoal", "Plain"]);
    assert.deepEqual(options(app).map((node) => node.props["data-export-look-option"]), Object.keys(EXPORT_LOOKS));
    assert.deepEqual(options(app).filter((node) => node.props["aria-selected"]).map(textOf), ["Plain"]);
    button(app).props.onClick();
    await app.settle();
    await pick(app, "ocean");
    assert.deepEqual([await chosen(), textOf(button(app))], [["ocean", null], "Ocean"], "the palette is not touched");
  });

  test(`${where}: a plan without it, subscriptions off: locked on Plain, with the words and no My plan; the choice is kept`, async () => {
    await m.db.shop.update(shopId, { exportLook: "ocean" });
    const app = await openSettings({ capabilities: NO_LOOKS, planCapabilities: NO_LOOKS, width });
    assert.deepEqual([textOf(button(app)), button(app).props.disabled, button(app).props["aria-describedby"]], ["Plain", true, "settings-export-look-hint settings-export-look-why"], "the hint (wide_v2, 23 Dec 2026), then the reason");
    assert.equal(why(app), LOCKED_WORDS);
    assert.equal(marked(app, "data-export-look-plan").length, 0);
    assert.deepEqual(await chosen(), ["ocean", null]);
  });

  test(`${where}: a plan without it, subscriptions on: a My plan button that opens it`, async () => {
    await m.shops.closeShop();
    ({ m, shopId } = await freshShop({ env: SUBSCRIPTIONS_ON }));
    const app = await openSettings({ capabilities: NO_LOOKS, planCapabilities: NO_LOOKS, width, env: SUBSCRIPTIONS_ON });
    assert.equal(why(app), LOCKED_WORDS);
    const plan = marked(app, "data-export-look-plan")[0];
    assert.equal(textOf(plan), "My plan");
    plan.props.onClick();
    await app.settle();
    if (width) assert.equal(app.params.settingsSection, "plan");
    else assert.equal(app.route, "MyPlan");
    await m.shops.closeShop();
  });

  test(`${where}: no row without a plan answer, for a salesperson, or when only the person's own list lacks it`, async () => {
    for (const options of [{}, { role: "salesperson", capabilities: undefined, planCapabilities: ALL }, { capabilities: without("choose_export_look"), planCapabilities: ALL }]) {
      const app = await openSettings({ ...options, width });
      assert.doesNotMatch(app.text(), /Excel look/);
    }
  });
}

test("each row asks for its own part of the plan", async () => {
  const app = await openSettings({ capabilities: without("choose_export_look"), planCapabilities: without("choose_export_look") });
  assert.deepEqual([button(app).props.disabled, marked(app, "data-palette-dropdown")[0].props.disabled], [true, false]);
});
