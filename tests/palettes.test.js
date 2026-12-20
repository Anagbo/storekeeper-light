import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVE_PALETTE, FALLBACK_PALETTE, PALETTES, paletteVariables, resolvePalette } from "../src/theme/palettes.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

const ROLES = ["primary", "onPrimary", "primaryPressed", "light", "onLight", "edge", "accent"];
const COLOUR = /^(#[0-9A-F]{6}|oklch\(\d+(\.\d+)?% \d+(\.\d+)? \d+(\.\d+)?\))$/;

test("VITE_PALETTE: a known key selects that palette", () => {
  const palettes = { default: {}, mint: {}, slate: {} };
  assert.equal(resolvePalette("mint", palettes), "mint");
  assert.equal(resolvePalette("slate", palettes), "slate");
  assert.equal(resolvePalette("default", palettes), "default");
});

test("VITE_PALETTE: unknown, empty or missing gives the current look, and the value is never logged", (context) => {
  const logs = ["log", "info", "warn", "error", "debug"].map((name) => context.mock.method(console, name, () => {}));
  for (const value of [undefined, null, "", " ", "pink", "MINT", " default", "toString", "__proto__", "constructor", 0, true, {}, ["default"]]) {
    assert.equal(resolvePalette(value), FALLBACK_PALETTE, String(JSON.stringify(value)));
  }
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
  assert.equal(FALLBACK_PALETTE, "default");
  assert.equal(ACTIVE_PALETTE, "default", "no VITE_PALETTE here");
});

test("every palette has all the roles, each with sub-roles that are colours, and no name twice", () => {
  for (const [key, palette] of Object.entries(PALETTES)) {
    assert.deepEqual(Object.keys(palette), ROLES, key);
    const names = Object.values(palette).flatMap((subRoles) => Object.keys(subRoles));
    assert.equal(new Set(names).size, names.length, `${key}: each sub-role belongs to one role`);
    for (const [role, subRoles] of Object.entries(palette)) {
      assert.ok(Object.keys(subRoles).length > 0, `${key} ${role}`);
      for (const [name, value] of Object.entries(subRoles)) assert.match(value, COLOUR, `${key} ${name}`);
    }
  }
});

test("styles.css has the default palette: the same variables with the same values", () => {
  for (const [name, value] of Object.entries(paletteVariables("default"))) assert.equal(THEME_COLOURS[name], value, name);
});
