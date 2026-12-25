import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const owedSource = readFileSync(new URL("../src/pos/OwedScreens.jsx", import.meta.url), "utf8");

test("POS Owed screen reads every open debt, limits only the rows that show, and exposes Show more", () => {
  assert.match(owedSource, /await loadAllUnpaidDebts\(\)/);
  assert.doesNotMatch(owedSource, /loadUnpaidDebtPage/, "no page of debts: the counts would be too low (owner 25 Dec 2026)");
  assert.match(owedSource, /<LimitedList rows=\{visibleCustomers\} \{\.\.\.listProps\}>/);
  assert.match(owedSource, /onChoose=\{setFilter\}/);
  assert.match(owedSource, /matchesOwedFilter/);
  assert.match(owedSource, /owedCounts\(openDebts\.debts\)/);
  assert.doesNotMatch(owedSource, /where\("status"\)\.equals\("unpaid"\)\.toArray\(\)/);
});
