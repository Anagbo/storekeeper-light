import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldPlaceholder } from "../src/pos/fieldPlaceholder.js";
import { PLACEHOLDER_EXCEPTIONS } from "../src/pos/fieldRules.js";
import { loadJsx, render, walk } from "./helpers/renderJsx.js";
import { drawSettings } from "./helpers/settingsPage.js";

// rules_global.field_placeholders, exception (decided 1 Dec 2026) and the rule on 47: the Shop name field
// in Settings shows the default "My shop" as its grey placeholder while no name was saved, never "For
// example: Ama’s Provisions" next to a header that says "My shop". The exception is listed once
// (PLACEHOLDER_EXCEPTIONS in src/pos/fieldRules.js) and served by the shared fieldPlaceholder.

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

test("the exception is listed once and served by the shared placeholder function", () => {
  // addShopName: Add a shop 86 names its own example (wiring 86, approved 2 Dec 2026).
  // shopAddress: Settings 47’s Shop address has no example (rules_global.receipt_identity, 15 Dec 2026).
  // currentPrice: Stock arrived 80’s New selling price shows the item’s current price (rules_global.cost_price_check).
  // priceLevelName: a price level's Name has no approved example text, so no placeholder.
  assert.deepEqual(Object.keys(PLACEHOLDER_EXCEPTIONS), ["settingsShopName", "addShopName", "currentPrice", "levelPrice", "shopAddress", "stockCount", "priceLevelName", "lowStockWarning", "countNow"]);
  assert.equal(PLACEHOLDER_EXCEPTIONS.settingsShopName.type, "shopName");
  assert.equal(fieldPlaceholder("shopName", { exception: "settingsShopName" }), "My shop");
  assert.equal(fieldPlaceholder("shopName"), "For example: Ama’s Provisions", "every other shop name field keeps the example");
  assert.throws(() => fieldPlaceholder("personName", { exception: "settingsShopName" }), TypeError, "only for its own type");
  assert.throws(() => fieldPlaceholder("shopName", { exception: "nope" }), TypeError, "an unknown exception");
});

async function shopNameField(props) {
  const { SettingsProfitTools } = await loadJsx("src/pos/SettingsScreens.jsx");
  const view = render({ type: SettingsProfitTools, props: { shopName: "My shop", onShopNameChange() {}, onBack() {}, onNavigate() {}, ...props } });
  await drawSettings(view);
  return [...walk(view.tree)].find((node) => node.type === "input" && node.props["data-field-type"] === "shopName");
}

for (const layoutMode of ["phone", "sidebar"]) {
  test(`47 (${layoutMode}): no name saved, the Shop name field is empty with My shop as its grey placeholder`, async () => {
    const input = await shopNameField({ savedShopName: "", layoutMode });
    assert.equal(input.props.value, "");
    assert.equal(input.props.placeholder, "My shop");
    assert.equal(input.props["data-example-placeholder"], "", "the grey example look");
  });

  test(`47 (${layoutMode}): a saved name fills the field; the placeholder is the usual example`, async () => {
    const input = await shopNameField({ savedShopName: "Ama’s Shop", shopName: "Ama’s Shop", layoutMode });
    assert.equal(input.props.value, "Ama’s Shop");
    assert.equal(input.props.placeholder, "For example: Ama’s Provisions");
  });
}
