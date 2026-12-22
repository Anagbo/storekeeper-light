import assert from "node:assert/strict";
import { test } from "node:test";
import { readColour, writeHex } from "../src/theme/colourMath.js";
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

// key: primary, light, onLight, edge, accent (the owner's six mocks, and moss of 22 Dec 2026; white on the primary everywhere).
const PRESETS = {
  slate: ["#374151", "#F3F4F6", "#1F2937", "#D1D5DB", "#374151"],
  lightgrey: ["#1D4ED8", "#EEF1F5", "#1E293B", "#CBD5E1", "#1D4ED8"],
  mint: ["#047857", "#E4F6EE", "#064E3B", "#9FD8BC", "#047857"],
  teal: ["#115E59", "#E3F3F1", "#134E4A", "#A5D4CF", "#115E59"],
  earth: ["#92400E", "#FAF1E4", "#5B2A0A", "#E2CBA8", "#92400E"],
  charcoal: ["#18212B", "#EFF5F3", "#18212B", "#C9D8D3", "#059669"],
  moss: ["#283A12", "#FAF1E4", "#5B2A0A", "#E2CBA8", "#283A12"]
};

test("the seven presets have the owner's exact values, and every shade is a 6-digit hex", () => {
  assert.deepEqual(Object.keys(PALETTES), ["default", ...Object.keys(PRESETS)]);
  for (const [key, wanted] of Object.entries(PRESETS)) {
    const { primary, onPrimary, light, onLight, edge, accent } = PALETTES[key];
    assert.deepEqual([primary.primary, light.light, onLight["on-light"], edge["edge-mid"], accent.accent], wanted, key);
    assert.equal(onPrimary["on-primary"], "#FFFFFF", key);
    for (const [name, value] of Object.entries(paletteVariables(key))) assert.match(value, /^#[0-9A-F]{6}$/, `${key} ${name}`);
    assert.deepEqual(Object.keys(paletteVariables(key)), Object.keys(paletteVariables("default")), `${key}: the same variables as default`);
  }
});

// The shades that simply are the role's base value in a preset (palettes.js), so two of them are equal there.
const BASE_SHADES = [["primary", "primary-alt", "primary-ink"], ["on-light", "on-light-alt", "on-light-tab"], ["edge-mid", "edge-strong"]];

test("every preset keeps the default's order of lightness inside a role", () => {
  for (const key of Object.keys(PRESETS)) {
    for (const [role, shades] of Object.entries(PALETTES.default).filter(([name]) => name !== "accent")) {
      const before = Object.entries(shades).map(([name, value]) => [name, readColour(value).l]);
      for (const [a, la] of before) {
        for (const [b, lb] of before) {
          // Under half a percent is the same step written twice (#CBD5E1 and slate 300).
          if (la - lb < 0.005 || BASE_SHADES.some((same) => same.includes(a) && same.includes(b))) continue;
          const [pa, pb] = [a, b].map((name) => readColour(PALETTES[key][role][name]).l);
          assert.ok(pa > pb, `${key}: ${a} (${pa.toFixed(3)}) is lighter than ${b} (${pb.toFixed(3)})`);
        }
      }
    }
    const l = (role, name) => readColour(PALETTES[key][role][name]).l;
    assert.ok(l("edge", "edge-soft") > l("edge", "edge-mid") && l("edge", "edge-mid") > l("edge", "edge-dim"), `${key}: soft, mid, dim`);
    assert.ok(l("light", "light-selection") < l("light", "light"), `${key}: selection is darker than light`);
  }
});

// The very dark primaries: darker still could not be seen, so their pressed look is lighter (paletteContrast.test.js).
const PRESSED_LIGHTER = { slate: "#57606E", charcoal: "#3B434C", moss: "#4A5A39" };

test("the pressed primary is 12 percent darker in lightness, or 18 percent white on a very dark one", () => {
  for (const [key, wanted] of Object.entries(PRESSED_LIGHTER)) assert.equal(PALETTES[key].primaryPressed["primary-pressed"], wanted, key);
  for (const key of Object.keys(PRESETS).filter((name) => !(name in PRESSED_LIGHTER))) {
    const { primary, primaryPressed } = PALETTES[key];
    const ratio = readColour(primaryPressed["primary-pressed"]).l / readColour(primary.primary).l;
    assert.ok(Math.abs(ratio - 0.88) < 0.01, `${key}: ${ratio}`);
  }
});

test("a colour read and written again is the same colour", () => {
  for (const value of ["#000000", "#FFFFFF", "#1D4ED8", "#92400E", "#10B981", "#CBD5E1"]) assert.equal(writeHex(readColour(value)), value);
});

test("styles.css has the default palette: the same variables with the same values", () => {
  for (const [name, value] of Object.entries(paletteVariables("default"))) assert.equal(THEME_COLOURS[name], value, name);
});
