import assert from "node:assert/strict";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { BLIND_KINDS, contrast, distance, seenWith } from "./helpers/colourContrast.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// Palette run 4 item 5: how far the fixed status colours are from each preset's primary and light surface, also as
// a colour-blind person sees them. The numbers are printed for the owner's choice; a small one is no failure,
// because a status always has its word. What must hold: a status word can be read on the light surfaces.
const STATUS = {
  paid: THEME_COLOURS["--color-status-money-in"],
  owed: THEME_COLOURS["--color-status-red-900"],
  notice: THEME_COLOURS["--color-status-brown"]
};

for (const key of Object.keys(PALETTES).filter((name) => name !== "default")) {
  test(`${key}: the status words can be read on its light surfaces; the distances are printed`, (context) => {
    const colour = (name) => paletteVariables(key)[`--color-${name}`];
    context.diagnostic(`${key} contrast: white on primary ${contrast("#FFFFFF", colour("primary")).toFixed(2)}, white on pressed ${contrast("#FFFFFF", colour("primary-pressed")).toFixed(2)}, on-light on light ${contrast(colour("on-light"), colour("light")).toFixed(2)}, card line ${contrast(colour("edge"), "#FFFFFF").toFixed(2)}, edge ${contrast(colour("edge-mid"), "#FFFFFF").toFixed(2)}, bar ${contrast(colour("accent"), "#FFFFFF").toFixed(2)}`);
    for (const [status, value] of Object.entries(STATUS)) {
      for (const surface of ["light", "light-tile"]) assert.ok(contrast(value, colour(surface)) >= 4.5, `${status} on ${surface}`);
      const [toPrimary, toLight] = ["primary", "light"].map((role) => [
        distance(value, colour(role)), ...BLIND_KINDS.map((kind) => distance(seenWith(kind, value), seenWith(kind, colour(role))))
      ].map((number) => number.toFixed(1)).join(" / "));
      context.diagnostic(`${key} ${status} (normal / no red / no green / no blue): primary ${toPrimary}; light ${toLight}`);
    }
  });
}

// How far a palette's primary is from the fixed notice brown: normal sight, no red, no green, no blue.
const fromNotice = (key) => {
  const primary = paletteVariables(key)["--color-primary"];
  return [distance(STATUS.notice, primary), ...BLIND_KINDS.map((kind) => distance(seenWith(kind, STATUS.notice), seenWith(kind, primary)))];
};
const rounded = (views) => views.map((number) => number.toFixed(1));

// The owner accepted this overlap on 22 Dec 2026: earth keeps its brown, and a notice still has its words and its amber.
test("earth: the primary is the notice brown itself, an overlap the owner accepted", () => {
  assert.equal(STATUS.notice, "#92400E");
  assert.deepEqual(rounded(fromNotice("earth")), ["0.0", "0.0", "0.0", "0.0"]);
});

// The owner's rule for moss: at least 18 apart, and at least 8 as a colour-blind person sees them.
test("moss: the primary can be told from the notice brown, in all four views", () => {
  const views = fromNotice("moss");
  assert.deepEqual(rounded(views), ["20.2", "9.2", "16.7", "23.1"]);
  assert.ok(views[0] >= 18 && views.every((number) => number >= 8));
});

test("the simulation: a grey stays grey, and red and green come closer without red or green sight", () => {
  for (const kind of BLIND_KINDS) assert.ok(distance("#808080", seenWith(kind, "#808080")) < 1, kind);
  const apart = distance("#C00000", "#008000");
  for (const kind of ["red", "green"]) assert.ok(distance(seenWith(kind, "#C00000"), seenWith(kind, "#008000")) < apart, kind);
});
