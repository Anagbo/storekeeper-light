import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { posText } from "../src/pos/viewerTexts.js"; // The words of the app and those of the owner who may only look.
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { applyRowStripe, devRowStripe, resolveRowStripe } from "../src/theme/rowStripe.js";
import { contrast } from "./helpers/colourContrast.js";
import { stripeOf } from "./helpers/rowStripe.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// rules_global.row_stripes: the strength of the stripe, its colour in every palette, and the one way to draw it.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("VITE_ROW_STRIPE: a whole number 0 to 15; above 15 is 15, anything else is 7", () => {
  for (const [value, expected] of [
    [undefined, 7], [null, 7], ["", 7], [" ", 7], ["text", 7], ["-3", 7], ["5.5", 7], ["5%", 7], ["1e1", 7], [{}, 7],
    ["0", 0], ["1", 1], ["5", 5], ["15", 15], ["16", 15], ["40", 15], ["999999999999999999999", 15]
  ]) assert.equal(resolveRowStripe(value), expected, JSON.stringify(value));
});

test("the page gets the clamped strength", () => {
  for (const [value, expected] of [["0", "0%"], ["8", "8%"], ["40", "15%"], ["text", "7%"], [undefined, "7%"]]) {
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
  assert.equal(at("", "4"), 4, "the build's own");
  assert.equal(at("?stripe=10", "4"), 10);
  assert.equal(at("", "4"), 10, "after a reload");
  assert.equal(at("?stripe=text", "4"), 7);
  assert.equal(at("", "4"), 10, "the unknown one was not kept");
  assert.equal(at("?stripe=40"), 15);
  assert.deepEqual([...kept], [["dev.stripe", "15"]]);
  assert.equal(at("?stripe=0"), 0);
  assert.equal(at("", "4"), 0, "0 is kept as 0");
  assert.equal(at("?stripe=default", "4"), 7);
  assert.equal(kept.size, 0);
  assert.equal(at("", "4"), 4, "afterwards the build's own again");
  const blocked = (search) => devRowStripe({ location: { search }, get localStorage() { throw new Error("blocked"); } }, "4");
  assert.equal(blocked("?stripe=9"), "9");
  assert.equal(blocked(""), "4");
});

test("the stripe role is the primary over white at S, in styles.css only, with 7 percent as the start", () => {
  assert.equal(THEME_COLOURS["--color-stripe"], "color-mix(in srgb, var(--color-primary) var(--row-stripe), white)");
  assert.match(css, /:root \{\s*--row-stripe: 7%;\s*\}/);
  // A palette that set its own would no longer follow its primary.
  for (const key of Object.keys(PALETTES)) assert.equal("--color-stripe" in paletteVariables(key), false, key);
});

test("the mix: 0 is white, 100 the primary, and the numbers in between", () => {
  assert.equal(stripeOf("earth", 0), "#FFFFFF");
  assert.equal(stripeOf("earth", 100), "#92400E");
  assert.equal(stripeOf("earth", 5), "#FAF5F3");
  assert.equal(stripeOf("earth", 15), "#EFE2DB");
});

const root = new URL("../src/", import.meta.url);
const sources = readdirSync(root, { recursive: true })
  .map((entry) => String(entry).replaceAll("\\", "/"))
  .filter((file) => /\.(jsx?|css)$/.test(file))
  .map((file) => [file, readFileSync(new URL(file, root), "utf8")]);

// rules_global.strips (25 Dec 2026) took the place of the stripes: the read-only lists are strips (src/pos/Strips.jsx).
// Which screens have them is in stripsEdge.test.js.
test("the old class row-stripes is nowhere", () => {
  assert.deepEqual(sources.filter(([, code]) => /row-stripes|stripe-reach/.test(code)).map(([file]) => file), []);
});

test("no list has stripes: no file colours every second row or uses the tint itself", () => {
  const own = /(?<![\w-])(?:even|odd|nth-[\w[\]()+-]+):|nth-(?:last-)?(?:child|of-type)|bg-stripe|--color-stripe/;
  const hits = sources.filter(([file]) => file !== "styles.css" && file !== "pos/Strips.jsx").flatMap(([file, code]) => code.split("\n").flatMap((line, index) => (own.test(line) && !/^\s*\/\//.test(line) ? [`${file}:${index + 1}`] : [])));
  assert.deepEqual(hits, []);
});

// rules_global.column_headings points 2, 3, 7 and 8: the lists with headings and their words. The owner confirmed Seller,
// Amount and Name on 24 Dec 2026; the others were on a screen before. Another word needs the owner.
const COLUMNS = {
  "pos/BestCustomers.jsx": [["Name", "Paid", "Last visit"]],
  "pos/HowMyStockFared.jsx": [["Item", "Arrived", "Quantity", "Sold", "Lost", "Left", "Sales", "Profit"]],
  "pos/MyMoneyBreakdowns.jsx": [["Seller", "Sales", "Amount"]],
  "pos/OwedByAge.jsx": [["How long", "Name", "Owing since", "Amount"]],
  "pos/ProfitDetails.jsx": [["Item", "Quantity", "Sold", "Paid for one", "Profit"]], // point 9, as the next two
  "pos/RunningOutSoon.jsx": [["Item", "Days left", "Left"]],
  "pos/SellersCard.jsx": [["Seller", "Sales", "Amount"]],
  // One table for two files. Items: Item name, Selling price, Cost, Quantity; stock: Item name, Quantity, Cost, New selling price.
  "pos/UploadItems.jsx": [["Item name", "Quantity", "Selling price", "Cost", "New selling price", "Quantity"]],
  "pos/ViewerChanges.jsx": [["What", "Before → after", "Shop", "Who", "Time"]],
  "pos/WhatSells.jsx": [["Item", "Sold", "Sales"], ["Item", "Left", "Last sold"]] // the second: Not sold in 30 days
};
// Selling price and Cost: the column names of the items file, which the owner approved on 29 Dec 2026.
// What, Before → after, Who and Time: Undone and changed (view_only_owner, 30 Dec 2026).
const CONFIRMED = ["Seller", "Amount", "Name", "Selling price", "Cost", "What", "Before → after", "Who", "Time"];
// Words of the same card before: in its title, or on each of its rows.
const SAME_CARD = ["How long", "Owing since", "Last visit", "Last sold"];

test("the column headings are words of the app, except those the owner confirmed", () => {
  const found = sources.flatMap(([file, code]) => [
    ...[...code.matchAll(/(?:heads=\{|const heads = )\[(.*)\][};]/g)].map(([, heads]) => {
      // Nothing but words of the list, and what decides whether a column is there.
      assert.doesNotMatch(heads.replace(/t\("[\w.]+"\)/g, ""), /["'`]/, `${file}: every heading comes from the words list`);
      return [file, [...heads.matchAll(/t\("([\w.]+)"\)/g)].map(([, key]) => [key, posText(key)])];
    }),
    // The columns of a StripTable (src/pos/Strips.jsx): head: t("…") in each one that has a word.
    // On one line, or written out over several after a condition (Upload items).
    ...[...code.matchAll(/(?:columns=\{|const columns = )(\[.*\])[};]/g), ...code.matchAll(/const columns = \w+\s*\?\s*(\[[^;]*?\n\s*\])\s*:/g)].filter(([, columns]) => /\bhead:/.test(columns)).map(([, columns]) => {
      const heads = [...columns.matchAll(/\bhead: t\("([\w.]+)"\)/g)].map(([, key]) => [key, posText(key)]);
      assert.equal(heads.length, columns.match(/\bhead:/g).length, `${file}: every heading comes from the words list`);
      return [file, heads];
    })
  ]);
  assert.equal(found.flatMap(([, heads]) => heads).length, sources.filter(([file]) => file !== "pos/DetailsList.jsx" && file !== "pos/Strips.jsx").reduce((count, [, code]) => count
    + [...code.matchAll(/(?:heads=\{|const heads = )\[(.*)\][};]/g)].reduce((sum, [, heads]) => sum + heads.match(/t\("/g).length, 0)
    + (code.match(/\bhead: /g) ?? []).length, 0), "the headings of every table were read");
  const tables = {};
  for (const [file, heads] of found) (tables[file] ??= []).push(heads.map(([, word]) => word));
  assert.deepEqual(tables, COLUMNS);
  // On another screen: another file shows the same key.
  const others = sources.filter(([file]) => !(file in COLUMNS) && !["pos/i18n.js", "pos/startTexts.js"].includes(file)).map(([, code]) => code).join("\n");
  for (const [key, word] of found.flatMap(([, heads]) => heads)) {
    if (CONFIRMED.includes(word) || SAME_CARD.includes(word)) continue;
    assert.ok(others.includes(`"${key}"`), `${word} is on another screen`);
  }
});

// The words a read-only row has:the neutral texts and the status colours. (Not the disabled grey: no such row.)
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
