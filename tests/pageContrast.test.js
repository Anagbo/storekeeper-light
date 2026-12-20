import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POS_THEME } from "../src/pos/theme.js";
import { SECONDARY_FILL, SOFT_TILE_EDGE } from "../src/pos/softTile.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// The page is white (owner, 20 Dec 2026). WCAG contrast on it, computed from the real tokens: the theme colours
// (theme.js), the example-text rule (styles.css) and the hairline classes (softTile.js). Text needs 4.5:1, a
// border or a field's outline 3:1. The card and button hairlines are decorative lines under 3:1; their numbers
// are printed and kept from getting fainter, not held to 3:1.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const luminance = (hex) => [1, 3, 5]
  .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

const PAGE = POS_THEME.color.pageBg;

function measure(t, name, colour) {
  assert.match(colour ?? "", /^#[0-9a-f]{6}$/i, `${name}: a colour was found`);
  const ratio = contrast(colour, PAGE);
  t.diagnostic(`${name} ${colour} on ${PAGE}: ${ratio.toFixed(2)}:1`);
  return ratio;
}

test("the page is white", () => {
  assert.equal(PAGE.toLowerCase(), "#ffffff");
  assert.equal(POS_THEME.cssVariables["--pos-page-bg"], PAGE);
});

test("text on the page is 4.5:1 or more: body, muted and example text", (t) => {
  const rule = read("src/styles.css").match(/textarea\[data-example-placeholder\]::placeholder\s*\{\s*color:\s*(#[0-9a-f]{6});\s*opacity:\s*1;/i);
  assert.match(read("src/styles.css"), /input\[data-example-placeholder\]::placeholder,/, "inputs and textareas share the rule");
  const text = {
    "body text (ink)": POS_THEME.color.ink,
    "muted text (muted)": POS_THEME.color.muted,
    "placeholder (data-example-placeholder)": rule?.[1]
  };
  for (const [name, colour] of Object.entries(text)) assert.ok(measure(t, name, colour) >= 4.5, `${name} is under 4.5:1`);
});

test("field outlines and the border token are 3:1 or more on the page", (t) => {
  const borders = { "border token": POS_THEME.color.border, "field outline (border-slate-500)": "#64748b" };
  for (const [name, colour] of Object.entries(borders)) assert.ok(measure(t, name, colour) >= 3, `${name} is under 3:1`);
});

test("the card and button hairlines: measured, and no fainter than #E2E8F0", (t) => {
  // The class names a role (border-edge); its colour is the variable of styles.css.
  const hex = (classes) => THEME_COLOURS[`--color-${classes.match(/\bborder-(edge(?:-[a-z]+)?)(?![-\w])/)?.[1]}`];
  const card = measure(t, "card and tile hairline", hex(SOFT_TILE_EDGE));
  const button = measure(t, "secondary button hairline", hex(SECONDARY_FILL));
  assert.ok(card >= 1.2 && button >= 1.4, `a hairline got fainter: card ${card.toFixed(2)}, button ${button.toFixed(2)}`);
});
