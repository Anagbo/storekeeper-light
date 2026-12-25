import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

// The spreadsheet library is big (about 1 MB), so it is loaded only when an Excel button is tapped: one file names
// it, and only inside import(). Offline it comes from the service worker's copy, which only the phone of a person who may
// export has (weight run, ITEM 4: it left the list every phone downloads; exportKeptEdge.test.js).
const LOADER = "export/loadExcel.js";
const root = new URL("../src/", import.meta.url);
const files = readdirSync(root, { recursive: true })
  .map((entry) => String(entry).replaceAll("\\", "/"))
  .filter((file) => /\.(?:[cm]?jsx?|css|json)$/.test(file));
const read = (file) => readFileSync(new URL(file, root), "utf8");
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

test("only src/export/loadExcel.js names the spreadsheet library", () => {
  assert.ok(files.includes(LOADER));
  // Not the contract (wiring.json): its rules name the library in a sentence, and it loads nothing.
  assert.deepEqual(files.filter((file) => file !== "pos/wiring.json" && /exceljs/i.test(read(file))), [LOADER]);
});

test("the loader names it once, inside import()", () => {
  const code = withoutComments(read(LOADER));
  assert.equal(code.match(/exceljs/gi).length, 1);
  assert.match(code, /\bimport\(\s*"exceljs"\s*\)/);
  assert.doesNotMatch(code, /^\s*(?:import|export)\b[^(]*\bfrom\b/m, "no static import");
});

test("offline: the worker's list has every .js file of the build, the library marked, and its chunk is not too big for it", () => {
  const config = readFileSync(new URL("../vite.config.js", import.meta.url), "utf8");
  const [, patterns] = config.match(/globPatterns:\s*\[([^\]]*)\]/) ?? [];
  assert.match(patterns ?? "", /"\*\*\/\*\.\{[^}"]*\bjs\b[^}"]*\}"/);
  assert.doesNotMatch(config, /globIgnores|maximumFileSizeToCacheInBytes|manualChunks/);
  assert.match(config, /manifestTransforms:\s*\[markOnDemand\]/);
  assert.match(read("sw.js"), /const files = self\.__WB_MANIFEST;\s*precacheAndRoute\(files\.filter\(\(\{ onDemand \}\) => !onDemand\)\);/);
  // The file a browser build takes, against the 2 MiB above which workbox leaves a file out.
  const { browser } = JSON.parse(readFileSync(new URL("../node_modules/exceljs/package.json", import.meta.url), "utf8"));
  const { size } = statSync(new URL(`../node_modules/exceljs/${browser}`, import.meta.url));
  assert.ok(size < 2 * 1024 * 1024, `${browser}: ${size} bytes`);
});
