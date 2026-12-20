import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Palette run 2: a light green surface, green text and icons, a selected green border and the selected tab follow
// a palette role (src/theme/palettes.js), so no screen writes the shade itself. Status greens have their own
// status-* names. Focus rings, edges and light greys are not covered here.
const files = readdirSync(new URL("../src/pos/", import.meta.url)).filter((name) => /\.jsx?$/.test(name));

function found(pattern) {
  const hits = [];
  for (const name of files) {
    readFileSync(new URL(`../src/pos/${name}`, import.meta.url), "utf8").split("\n").forEach((line, index) => {
      if (!/^\s*(\/\/|\{\/\*)/.test(line) && pattern.test(line)) hits.push(`${name}:${index + 1}`);
    });
  }
  return hits;
}

test("no screen writes its own light green surface", () => {
  assert.deepEqual(found(/\bbg-((emerald|green)-(50|100|200)\b|\[#(D1FAE5|E3F4EA)\])|\bring-emerald-300\b/i), []);
});

test("no screen writes its own green text or icon colour", () => {
  assert.deepEqual(found(/^(?!.*border-t-\[3px\]).*\btext-((emerald|green)-\d+\b|\[#03543F\])/i), []); // the tab slot is item 3b
});

// PinField's active box and the textarea's focus:border are focus rings (run 3).
test("no screen writes its own green border of a selected state", () => {
  assert.deepEqual(found(/^(?!.*border-t-\[3px\]).*(?<![:!\w-])border-(emerald-\d+|\[#(03543F|064E3B)\])|shadow-\[[^\]]*#(03543F|064E3B)/i), []);
});
