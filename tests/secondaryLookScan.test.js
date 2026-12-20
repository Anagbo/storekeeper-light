import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SECONDARY_DISABLED, SECONDARY_FILL, SECONDARY_TINT } from "../src/pos/softTile.js";

// rules_global.visual_system 16b a (17 Dec 2026, the owner chose white): every secondary button and every
// unselected chip is white #FFFFFF with a 1px #CBD5E1 hairline and dark-green #064E3B text. The pale tint
// #EEF5F0 is no longer used for buttons or chips, so it must not appear anywhere in the app's source.
const SRC = join(import.meta.dirname, "..", "src");
const sources = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return sources(path);
  return /\.(jsx?|css)$/.test(entry.name) ? [path] : [];
});

test("16b a: the secondary look is white with the 1px #CBD5E1 hairline and dark-green text, written once", () => {
  const classes = SECONDARY_TINT.split(/\s+/);
  for (const cls of ["bg-white", "border!", "border-edge-strong!", "text-primary-ink"]) assert.ok(classes.includes(cls), cls);
  assert.ok(SECONDARY_TINT.startsWith(SECONDARY_FILL), "the bin and the other controls share one fill and line");
  assert.match(SECONDARY_DISABLED, /disabled:bg-\[#E2E8F0\]/, "disabled stays the grey");
  assert.match(SECONDARY_DISABLED, /disabled:border-transparent!/, "disabled shows no hairline");
});

test("16b a: the old pale tint #EEF5F0 is used nowhere in src (buttons, chips or anything else)", () => {
  const hits = sources(SRC).filter((file) => /#EEF5F0/i.test(readFileSync(file, "utf8")));
  assert.deepEqual(hits, []);
});
