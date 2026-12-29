import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { posText } from "../src/pos/i18n.js";

// Owner decision 28 Nov 2026: "Spent money" became "Money spent" (it parallels "Money in"). No visible
// string may still read "Spent money". ("Spent GH₵x saved." in expenseNotice.js is a separate sentence.)

const source = ["startTexts", "i18n"].map((file) => readFileSync(new URL(`../src/pos/${file}.js`, import.meta.url), "utf8")).join("");
const keys = [...source.matchAll(/^\s*"([\w.]+)":\s*"/gm)].map((match) => match[1]);

test("i18n: no visible string equals or starts with \"Spent money\"", () => {
  assert.ok(keys.length > 100, `found ${keys.length} strings`);
  const old = keys.filter((key) => /^spent money/i.test(posText(key).trim()));
  assert.deepEqual(old, [], `still "Spent money": ${old.join(", ")}`);
});

test("i18n: the Home button, the spent row label, screen 44 and its planned title read \"Money spent\"", () => {
  for (const key of ["home.spentMoneyAction", "home.transaction.spent", "expense.title", "planned.titles.SpentMoney"]) {
    assert.equal(posText(key), "Money spent", key);
  }
});
