import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { root, testFiles, tierOf, tiers } from "../scripts/tier-lists.mjs";

// npm run test:fast / test:slow: the tier comes from each file's imports, so a new file cannot be missed.
test("every test file under tests/ is in exactly one tier", () => {
  const { fast, slow } = tiers();
  const all = testFiles();
  assert.ok(all.length > 0);
  assert.deepEqual([...fast, ...slow].sort(), all, "fast and slow together are every test file");
  assert.deepEqual(fast.filter((file) => slow.includes(file)), [], "no file in both tiers");
  assert.ok(fast.length > 0 && slow.length > 0);
});

// tests/e2e/ holds scripts run by hand against the real backend (reconnectReset.e2e.js): never a tier.
test("the e2e scripts are in neither tier", () => {
  assert.ok(existsSync(join(root, "tests/e2e/reconnectReset.e2e.js")));
  assert.ok(existsSync(join(root, "tests/e2e/phoneWorker.js")));
  assert.deepEqual(testFiles().filter((file) => file.startsWith("tests/e2e/")), []);
});

test("the full-app harness, the payment sweeps and the real browser are slow; plain Node files are fast", () => {
  for (const file of [
    "tests/draftSurvivesBackCredit.test.js", // posAppHarness
    "tests/paymentSweep19a.test.js", // paymentSweeps (posAppHarness inside)
    "tests/paymentSweep16And27Collect.test.js", // screenSweep and paymentSweeps
    "tests/wide19D10.test.js", // posAppHarness
    "tests/addButtonWidths.test.js", // withEdgeApp
    "tests/balanceCorrectedLayout.test.js" // browserLayout (real Edge)
  ])assert.equal(tierOf(file), "slow", file);
  assert.equal(tierOf("tests/posReceiptsFlag.test.js"), "fast");
  assert.equal(tierOf("tests/testTiers.test.js"), "fast");
});
