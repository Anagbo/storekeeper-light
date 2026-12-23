import assert from "node:assert/strict";
import { test } from "node:test";
import { devChoice } from "../src/theme/devPalette.js";
import { forgetPalette, rememberPalette, startPalette } from "../src/theme/rememberedPalette.js";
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

// sweep_30b point 26 (23 Dec 2026): the start paints the palette the shop was last drawn in on this phone.
test("startPalette: the remembered palette, the build's when there is none, an unknown one or no storage", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const kept = new Map();
  const put = (value) => Object.defineProperty(globalThis, "localStorage", { configurable: true, ...value });
  try {
    put({ value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) } });
    assert.equal(startPalette("mint"), "mint", "nothing remembered: the build's");
    rememberPalette("teal");
    assert.deepEqual([...kept.values()], ["teal"], "only the palette's name is kept");
    assert.equal(startPalette("mint"), "teal");
    rememberPalette("default");
    assert.equal(startPalette("mint"), "default", "a shop that went back to Green");
    rememberPalette("sunrise");
    assert.equal(startPalette("mint"), "mint", "a palette this build does not know");
    forgetPalette();
    assert.equal(kept.size, 0, "forgotten");
    put({ get() { throw new Error("blocked"); } });
    rememberPalette("teal");
    forgetPalette();
    assert.equal(startPalette("mint"), "mint", "storage is blocked: the start is as before");
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  }
});
