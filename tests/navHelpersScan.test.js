import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Tests reach screens through the navigation helpers (tests/helpers/posAppHarness.js, edgeApp.js), so that a
// change of the shell changes the helpers and not 150 test files. This scan fails when a test file outside
// the allowlist taps the Menu, taps Sell from the start, or asserts the Home route by hand.
//   Sell        -> app.toSell()                       (the keypad: app.sellByAmount())
//   Menu        -> app.openMenu() / app.menuRow(row)  (Edge: openMenu(source), menuRow(row, { menu }))
//   bottom bar  -> app.tab("Owed")
//   Home route  -> app.expectAtStart() for "the app opens on its start screen", app.expectAtHome() for "Home's content is shown"
const RAW = [
  { name: 'a raw Sell tap', use: "app.toSell()", re: /\.tap\(\s*(\/\^Sell\$\/|"Sell")\s*\)|\bclick\(\s*(?:[a-z]+,\s*)?"\^Sell\$"|steps\(\[\s*"\^Sell\$"/ },
  { name: 'a raw Menu tap', use: "app.openMenu() or app.menuRow(row)", re: /\.(?:tap|click)\(\s*["/]\^?Open menu|steps\(\[[^\]]*"\^?Open menu|\.menu\(/ },
  { name: 'a raw Home route assertion', use: "app.expectAtStart() or app.expectAtHome()", re: /\.route,\s*"Home"|\.route\s*===\s*"Home"/ }
];

// Files that are ABOUT the Menu, the bottom bar, Home or the start screen (class S of the test-prep report):
// they keep the raw taps and are rewritten together with the new shell.
const ABOUT_THE_SHELL = [
  "menuNavigation", "wideShell", "headerHomeTile", "headerAlwaysVisible", "shellHeight", "bottomGap35", "setupRootBack",
  "capabilitiesApp", "freePlan", "freshPhoneStaffPath", "salespersonMoney", "salespersonWording", "customerRecord73"
];
// Files whose own driver cannot call the helper (their own browser page, a local click wrapper that adds
// a message, or a table of Menu steps); the taps stay as they were.
const OWN_DRIVER = [
  "reasonOn18Layout", "serverUnreachable", "sellerPathsEdge", "sellerSellingEdge", "freePlanEdge", "requireItemsSettingsEdge", "planLimitNoticeEdge"
];
export const ALLOWED = new Set([...ABOUT_THE_SHELL, ...OWN_DRIVER].map((name) => `${name}.test.js`));

export function rawNavigation(text) {
  const found = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*\/\//.test(line)) return;
    for (const kind of RAW) if (kind.re.test(line)) found.push({ line: index + 1, kind });
  });
  return found;
}

test("no test outside the allowlist taps the Menu or Sell, or asserts the Home route, by hand", () => {
  const problems = [];
  for (const file of readdirSync(new URL("./", import.meta.url)).filter((name) => name.endsWith(".test.js"))) {
    if (file.startsWith("navHelpers") || ALLOWED.has(file)) continue;
    const text = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    for (const { line, kind } of rawNavigation(text)) problems.push(`tests/${file}:${line} has ${kind.name}: use ${kind.use}`);
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}\n(the helpers are in tests/helpers/posAppHarness.js and edgeApp.js)`);
});

test("the scan sees what it is meant to see", () => {
  assert.equal(rawNavigation('await app.tap(/^Sell$/);').length, 1);
  assert.equal(rawNavigation('await app.tap("Sell");').length, 1);
  assert.equal(rawNavigation('await app.click("^Sell$");').length, 1);
  assert.equal(rawNavigation('await app.steps(["^Sell$", "^Rice"]);').length, 1);
  assert.equal(rawNavigation('await app.tap("Open menu");').length, 1);
  assert.equal(rawNavigation('await app.steps(["^Open menu$", "^My money"]);').length, 1);
  assert.equal(rawNavigation('await app.menu("Items");').length, 1);
  assert.equal(rawNavigation('assert.equal(app.route, "Home");').length, 1);
  assert.equal(rawNavigation('assert.equal(app.route, "Home", "msg");').length, 1);
  // The helpers and what they take are fine.
  assert.equal(rawNavigation('await app.toSell();').length, 0);
  assert.equal(rawNavigation('await app.openMenu("^Open menu$|^Menu$");').length, 0);
  assert.equal(rawNavigation('await app.menuRow("My money");').length, 0);
  assert.equal(rawNavigation('await app.steps(["sell:amount", "^5$"]);').length, 0);
  assert.equal(rawNavigation('app.expectAtHome();').length, 0);
  assert.equal(rawNavigation('// await app.tap(/^Sell$/);').length, 0);
});
