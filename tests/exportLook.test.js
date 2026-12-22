import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLook, exportLookKey } from "../src/export/exportLook.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { posText } from "../src/pos/i18n.js";

// rules_global.looks_setting for the Excel files: which look a shop's file is drawn in. The row in Settings is in
// tests/excelLookRow.test.js.
test("the eight looks, in the order and with the names of the owner", () => {
  assert.deepEqual(Object.keys(EXPORT_LOOKS).map((key) => posText(`exportLook.${key}`)), ["Green", "Ocean", "Sunset", "Berry", "Slate", "Sand", "Charcoal", "Plain"]);
  assert.equal(posText("settings.excelLook"), "Excel look");
});

test("exportLookKey: nothing until a shop is open and its record is read", () => {
  assert.equal(exportLookKey({ shopId: null, exportLook: "ocean", planAllows: true }), null, "no shop open");
  assert.equal(exportLookKey({ shopId: "s-1", exportLook: undefined, planAllows: true }), null, "not read yet");
});

test("exportLookKey: the shop's choice when the plan allows it, else the build's look; a key not known is Plain", () => {
  for (const [exportLook, planAllows, expected] of [
    ["ocean", true, "ocean"], ["plain", true, "plain"], [null, true, "berry"], ["ocean", false, "berry"], ["neon", true, "plain"], ["neon", false, "berry"], ["toString", true, "plain"], ["mint", true, "plain"]
  ]) assert.equal(exportLookKey({ shopId: "s-1", exportLook, planAllows, buildKey: "berry" }), expected, `${exportLook} ${planAllows}`);
  assert.equal(exportLookKey({ shopId: "s-1", exportLook: null, planAllows: true }), "plain", "no VITE_EXPORT_THEME here");
});

test("VITE_EXPORT_THEME: a known key, else Plain", () => {
  for (const key of Object.keys(EXPORT_LOOKS)) assert.equal(buildLook(key), key);
  for (const value of [undefined, null, "", " ", "Green", "mint", "default", "toString", "__proto__", 0, true]) assert.equal(buildLook(value), "plain", String(value));
});
