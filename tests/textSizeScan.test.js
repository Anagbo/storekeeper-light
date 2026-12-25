import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { ALLOW } from "./textSizeAllowList.js";

// rules_global.helper_size: no text below 17px anywhere in src. It reads every way a size is written there:
// Tailwind size classes (text-xs, text-sm, text-base, text-[15px], text-[length:...], text-[1rem]), font-size
// in CSS, fontSize in inline styles and SVG, the floor of a clamp(), and the size text inherits when it has none.
// The one exception by rule is the helper line, the 13px token text-helper (below and in helperLines.test.js).

const MIN = 17;
const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.(jsx?|css)$/.test(file));
const read = (file) => readFileSync(new URL(file, SRC), "utf8").replace(/\r\n/g, "\n");
// Comments out, so a comment about an old size is not a size. (A "//" after a colon or quote is a web address.)
const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const toPx = (number, unit) => Number(number) * (unit === "rem" || unit === "em" ? 16 : 1);

// The smallest size a CSS size value can give: a clamp() by its floor, max() by its largest fixed part, else any
// fixed length in it below the limit (min(22px, ...) included).
function tooSmall(value) {
  const clamp = value.match(/^clamp\(\s*([0-9.]+)(px|rem|em)/);
  if (clamp) return toPx(clamp[1], clamp[2]) < MIN;
  const lengths = [...value.matchAll(/(?<![\w.])([0-9]*\.?[0-9]+)(px|rem|em)\b/g)].map(([, number, unit]) => toPx(number, unit));
  if (value.startsWith("max(")) return Math.max(...lengths) < MIN;
  if (/^[0-9.]+$/.test(value)) return Number(value) < MIN;
  return lengths.some((px) => px < MIN);
}

function found(file) {
  const text = code(file);
  const sizes = [];
  for (const [, size] of text.matchAll(/(?<![\w-])(text-(?:xs|sm|base))(?![\w-])/g)) sizes.push(size);
  for (const [size, value] of text.matchAll(/(?<![\w-])text-\[(?:length:)?((?:clamp|min|max)\([^\]]*\)|[0-9.]+(?:px|rem|em))\]/g)) {
    if (tooSmall(value)) sizes.push(size);
  }
  for (const [, value] of text.matchAll(/font-size:\s*([^;}!]+)/g)) if (tooSmall(value.trim())) sizes.push(`font-size: ${value.trim()}`);
  for (const [, value] of text.matchAll(/(?<![\w-])fontSize(?:=\{?|:\s*)\s*["'`]?((?:clamp|min|max)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|[0-9.]+(?:px|rem|em)?)/g)) {
    if (tooSmall(value)) sizes.push(`fontSize ${value}`);
  }
  // A size helper that returns a string (phoneHeroSize and friends) is read by its floor too.
  for (const [, value] of text.matchAll(/return `(clamp\([^`]*)`/g)) if (tooSmall(value)) sizes.push(value);
  return sizes;
}

test("no text in src is below 17px outside the allow-list", () => {
  const counts = new Map();
  for (const file of files) for (const size of found(file)) counts.set(`${file} ${size}`, (counts.get(`${file} ${size}`) ?? 0) + 1);
  const allowed = new Map(ALLOW.map(({ file, size, count }) => [`${file} ${size}`, count]));
  const loose = [...counts].filter(([key, count]) => count !== allowed.get(key)).map(([key, count]) => `${key} x${count}`);
  assert.deepEqual(loose, [], "make it 17px or larger, or (only a tab label, a chart number or a non-text mark) add it to tests/textSizeAllowList.js");
  assert.deepEqual([...allowed.keys()].filter((key) => !counts.has(key)), [], "allow-list entries with nothing to allow");
});

// rules_global.wide_v2 HELPER LINE SIZE (owner, 23 Dec 2026): the grey helper lines went from 17px to a fixed 13px,
// phone and wide. They have ONE token, so the exception stays one place: no build variable, no media query, no second value.
test("the helper line is one 13px token", () => {
  const css = code("styles.css");
  assert.deepEqual([...css.matchAll(/--text-helper:\s*([^;]+);/g)].map(([, value]) => value.trim()), ["13px"]);
  for (const file of files) {
    if (file !== "styles.css") assert.doesNotMatch(code(file), /--text-helper/, `${file}: the size is set in styles.css only`);
    assert.doesNotMatch(code(file), /\w+:text-helper/, `${file}: 13px on phone and wide alike`);
  }
});

// rules_global.strips point 3 (owner, 25 Dec 2026): the text in the strips of a read-only list is 15px, one token that
// only the module that draws them uses.
test("the text in the strips is one 15px token, in src/pos/Strips.jsx only", () => {
  assert.deepEqual([...code("styles.css").matchAll(/--text-strip:\s*([^;]+);/g)].map(([, value]) => value.trim()), ["15px"]);
  assert.deepEqual(files.filter((file) => file !== "styles.css" && /(?<![\w-])(?:--)?text-strip(?![\w-])/.test(code(file))), ["pos/Strips.jsx"]);
  const sizes = [...code("pos/Strips.jsx").matchAll(/(?<![\w-])text-(?:strip|helper|\[\d+px\])/g)].map(([size]) => size);
  assert.deepEqual([...new Set(sizes)].sort(), ["text-[17px]", "text-[19px]", "text-helper", "text-strip"], "17px on the card, 19px for its title and figure (point 8), 13px for a helper line");
});

test("text without a size of its own is 17px", () => {
  assert.match(code("styles.css"), /\bbody \{[^}]*\bfont-size: 17px;/);
});
