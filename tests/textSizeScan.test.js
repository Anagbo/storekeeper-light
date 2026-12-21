import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { ALLOW } from "./textSizeAllowList.js";

// rules_global.helper_size: no text below 17px anywhere in src. It reads every way a size is written there:
// Tailwind size classes (text-xs, text-sm, text-base, text-[15px], text-[length:...], text-[1rem]), font-size
// in CSS, fontSize in inline styles and SVG, the floor of a clamp(), and the size text inherits when it has none.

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

test("text without a size of its own is 17px", () => {
  assert.match(code("styles.css"), /\bbody \{[^}]*\bfont-size: 17px;/);
});
