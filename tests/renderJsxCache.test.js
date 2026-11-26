import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx } from "./helpers/renderJsx.js";

// The loadJsx cache is keyed by the screen's absolute path and its env (feature flags).
// A flag-on compile must never be handed back for a flag-off request, or the reverse.
const SCREEN = "src/pos/SaleRecorded.jsx";
const OFF = {};
const ON = { VITE_ENABLE_POS_RECEIPTS: "true" };

test("loadJsx: the same screen and flag value returns the same compiled module", async () => {
  assert.equal(await loadJsx(SCREEN, OFF), await loadJsx(SCREEN, OFF));
  assert.equal(await loadJsx(SCREEN, ON), await loadJsx(SCREEN, ON));
  assert.equal(await loadJsx(`./${SCREEN}`, ON), await loadJsx(SCREEN, ON), "same absolute path, same entry");
});

test("loadJsx: flag on and flag off are separate compiles, never returned for each other", async () => {
  const off = await loadJsx(SCREEN, OFF);
  const on = await loadJsx(SCREEN, ON);
  assert.notEqual(off, on);
  assert.notEqual(off.default, on.default);
});
