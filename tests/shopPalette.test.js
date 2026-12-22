import assert from "node:assert/strict";
import { test } from "node:test";
import { devChoice } from "../src/theme/devPalette.js";
import { shopPaletteKey } from "../src/theme/shopPalette.js";

// rules_global.looks_setting: which palette the open shop draws (src/pos/ShopPalette.jsx). The drawing itself is in
// tests/looksPaletteEdge.test.js.
test("shopPaletteKey: nothing to draw until a shop is open and its record is read", () => {
  assert.equal(shopPaletteKey({ shopId: null, appPalette: null, planAllows: true, buildKey: "mint" }), null, "no shop open");
  assert.equal(shopPaletteKey({ shopId: "s-1", appPalette: undefined, planAllows: true, buildKey: "mint" }), null, "not read yet");
});

test("shopPaletteKey: the shop's choice when the plan allows it, else the build's palette", () => {
  for (const [appPalette, planAllows, expected] of [
    ["teal", true, "teal"], ["moss", true, "moss"],["default", true, "default"], [null, true, "mint"], ["teal", false, "mint"], ["sunrise", true, "default"]
  ]) assert.equal(shopPaletteKey({ shopId: "s-1", appPalette, planAllows, buildKey: "mint" }), expected, `${appPalette} ${planAllows}`);
  assert.equal(shopPaletteKey({ shopId: "s-1", appPalette: null, planAllows: true }), "default", "no VITE_PALETTE here");
});

test("devChoice: the ?palette= preview or the remembered one, null when there is none", () => {
  const kept = new Map();
  const localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  const at = (search) => devChoice({ location: { search }, localStorage });
  assert.equal(at(""), null);
  assert.equal(at("?palette=mint"), "mint");
  assert.equal(at(""), "mint", "remembered");
  assert.equal(at("?palette=default"), "default");
  assert.equal(at(""), null, "forgotten");
  assert.equal(devChoice({ location: { search: "" }, get localStorage() { throw new Error("blocked"); } }), null);
});
