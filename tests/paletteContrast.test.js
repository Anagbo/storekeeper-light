import assert from "node:assert/strict";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { contrast } from "./helpers/colourContrast.js";

// Palette run 4 item 1 (master item 4b): the words of every preset can be read. A light edge or bar under 3:1 is
// decoration on purpose; it is listed here with its measured number, so it can not get paler unseen.
const PRESETS = Object.keys(PALETTES).filter((key) => key !== "default");
const colours = (key) => {
  const variables = paletteVariables(key);
  return (name) => variables[`--color-${name}`];
};
const round = (number) => Math.round(number * 100) / 100;

const EDGE_UNDER_3 = { slate: 1.47, lightgrey: 1.48, mint: 1.61, teal: 1.63, earth: 1.57, charcoal: 1.47 };
const ACCENT_UNDER_3 = { charcoal: 2.54 };

for (const key of PRESETS) {
  test(`${key}: the words on the button, on a light surface and on white have at least 4.5:1`, () => {
    const colour = colours(key);
    for (const fill of ["primary", "primary-alt", "primary-ink", "primary-pressed"]) {
      assert.ok(contrast(colour("on-primary"), colour(fill)) >= 4.5, `on-primary on ${fill}`);
    }
    for (const text of ["on-light", "on-light-alt", "on-light-tab", "on-light-deep"]) {
      for (const surface of ["light", "light-tab", "light-strong", "light-icon", "light-avatar", "light-tile", "light-press"]) {
        assert.ok(contrast(colour(text), colour(surface)) >= 4.5, `${text} on ${surface}: ${round(contrast(colour(text), colour(surface)))}`);
      }
    }
    // Links, prices and secondary button words on white and on a soft tile.
    for (const surface of ["#FFFFFF", colour("light-tile"), colour("light-press")]) {
      assert.ok(contrast(colour("primary"), surface) >= 4.5, `primary on ${surface}: ${round(contrast(colour("primary"), surface))}`);
    }
  });

  test(`${key}: the selected tab word is the primary, at least 4.5:1 on white and on the tab`, () => {
    const colour = colours(key);
    for (const word of ["accent-label", "accent-word"]) {
      assert.equal(colour(word), colour("primary"), word);
      assert.ok(contrast(colour(word), "#FFFFFF") >= 4.5, `${word} on white`);
      assert.ok(contrast(colour(word), colour("light-tab")) >= 4.5, `${word} on the selected tab`);
    }
  });

  test(`${key}: the focus ring has at least 3:1 on white`, () => {
    assert.ok(contrast(colours(key)("primary-ring"), "#FFFFFF") >= 3);
  });
}

for (const key of Object.keys(PALETTES)) {
  test(`${key}: the pressed primary can be told from the primary (1.2 or more), with white words at 4.5:1`, (context) => {
    const [primary, pressed] = ["primary", "primary-pressed"].map(colours(key));
    const [apart, words] = [contrast(primary, pressed), contrast("#FFFFFF", pressed)];
    context.diagnostic(`${key}: primary ${primary}, pressed ${pressed}, apart ${apart.toFixed(3)}, white on pressed ${words.toFixed(2)}`);
    assert.ok(apart >= 1.2, `apart ${apart.toFixed(3)}`);
    assert.ok(words >= 4.5, `white on pressed ${words.toFixed(2)}`);
  });
}

test("the edge against white: at least 3:1, or listed with its number", () => {
  const under = PRESETS.map((key) => [key, round(contrast(colours(key)("edge-mid"), "#FFFFFF"))]).filter(([, number]) => number < 3);
  assert.deepEqual(Object.fromEntries(under), EDGE_UNDER_3);
});

test("the selected tab bar against white: at least 3:1, or listed with its number", () => {
  const under = PRESETS.map((key) => [key, round(contrast(colours(key)("accent"), "#FFFFFF"))]).filter(([, number]) => number < 3);
  assert.deepEqual(Object.fromEntries(under), ACCENT_UNDER_3);
});
