import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { applyRowStripe, devRowStripe, resolveRowStripe } from "../src/theme/rowStripe.js";
import { contrast } from "./helpers/colourContrast.js";
import { stripeOf } from "./helpers/rowStripe.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// rules_global.row_stripes: the strength of the stripe, its colour in every palette, and the one way to draw it.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("VITE_ROW_STRIPE: a whole number 0 to 15; above 15 is 15, anything else is 5", () => {
  for (const [value, expected] of [
    [undefined, 5], [null, 5], ["", 5], [" ", 5], ["text", 5], ["-3", 5], ["5.5", 5], ["5%", 5], ["1e1", 5], [{}, 5],
    ["0", 0], ["1", 1], ["5", 5], ["15", 15], ["16", 15], ["40", 15], ["999999999999999999999", 15]
  ]) assert.equal(resolveRowStripe(value), expected, JSON.stringify(value));
});

test("the page gets the clamped strength", () => {
  for (const [value, expected] of [["0", "0%"], ["8", "8%"], ["40", "15%"], ["text", "5%"], [undefined, "5%"]]) {
    const set = {};
    applyRowStripe(value, { style: { setProperty: (name, wanted) => { set[name] = wanted; } } });
    assert.deepEqual(set, { "--row-stripe": expected }, String(value));
  }
});

const phone = () => {
  const kept = new Map();
  const localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  return { kept, at: (search, built) => resolveRowStripe(devRowStripe({ location: { search }, localStorage }, built)) };
};

test("?stripe=N is remembered on that phone, ?stripe=default clears it, an unknown value changes nothing", () => {
  const { at, kept } = phone();
  assert.equal(at("", "7"), 7, "the build's own");
  assert.equal(at("?stripe=10", "7"), 10);
  assert.equal(at("", "7"), 10, "after a reload");
  assert.equal(at("?stripe=text", "7"), 5);
  assert.equal(at("", "7"), 10, "the unknown one was not kept");
  assert.equal(at("?stripe=40"), 15);
  assert.deepEqual([...kept], [["dev.stripe", "15"]]);
  assert.equal(at("?stripe=0"), 0);
  assert.equal(at("", "7"), 0, "0 is kept as 0");
  assert.equal(at("?stripe=default", "7"), 5);
  assert.equal(kept.size, 0);
  assert.equal(at("", "7"), 7, "afterwards the build's own again");
  const blocked = (search) => devRowStripe({ location: { search }, get localStorage() { throw new Error("blocked"); } }, "7");
  assert.equal(blocked("?stripe=9"), "9");
  assert.equal(blocked(""), "7");
});

test("the stripe role is the primary over white at S, in styles.css only, with 5 percent as the start", () => {
  assert.equal(THEME_COLOURS["--color-stripe"], "color-mix(in srgb, var(--color-primary) var(--row-stripe), white)");
  assert.match(css, /:root \{\s*--row-stripe: 5%;\s*\}/);
  assert.match(css, /\.row-stripes > :nth-child\(even\) \{\s*background-color: var\(--color-stripe\);\s*\}/);
  // A palette that set its own would no longer follow its primary.
  for (const key of Object.keys(PALETTES)) assert.equal("--color-stripe" in paletteVariables(key), false, key);
});

test("the mix: 0 is white, 100 the primary, and the numbers in between", () => {
  assert.equal(stripeOf("earth", 0), "#FFFFFF");
  assert.equal(stripeOf("earth", 100), "#92400E");
  assert.equal(stripeOf("earth", 5), "#FAF5F3");
  assert.equal(stripeOf("earth", 15), "#EFE2DB");
});

// The words a read-only row has: the neutral texts and the status colours. (Not the disabled grey: no such row.)
const WORDS = ["#0F172A", "#334155", "#475569", "#03543F", "#92400E", "#B91C1C"];

for (const key of Object.keys(PALETTES)) {
  test(`${key}: at S=5 the stripe can be told from white and is paler than the light tint; at S=15 its words have 4.5:1`, (context) => {
    const light = paletteVariables(key)["--color-light"];
    const [stripe, strongest] = [stripeOf(key, 5), stripeOf(key, 15)];
    const least = Math.min(...WORDS.map((word) => contrast(word, strongest)));
    context.diagnostic(`${key}: ${stripe} ${contrast(stripe, "#FFFFFF").toFixed(3)}, light ${contrast(light, "#FFFFFF").toFixed(3)}, words at 15 ${least.toFixed(2)}`);
    assert.ok(contrast(stripe, "#FFFFFF") >= 1.05, "it is not white");
    assert.ok(contrast(stripe, "#FFFFFF") < contrast(light, "#FFFFFF"), "it is paler than a button's tint");
    assert.ok(least >= 4.5, `words ${least.toFixed(2)}`);
  });
}
