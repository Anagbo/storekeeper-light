import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Class strings must not join two classes into one. On 2 Dec 2026 `overflow-y-auto${side}` produced
// `overflow-y-autopx-6` and the padding vanished on three Settings panes. This scan reports, in class
// template literals and in string pieces joined with +:
//   a. two interpolations stuck together (`}${`);
//   b. an interpolation touching a class word (`word${x}` or `${x}word`);
//   c. a string piece ending in a class prefix (`px-`, `hover:`) and joined to another piece with +.
// Tailwind cannot see a class built from pieces, so `grid-cols-${n}` is never allowed.

// ALLOW: one place for intentional cases. Key "path:line" (relative to repo root, forward slashes), value = reason.
export const ALLOW = {};

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(jsx?)$/.test(name) ? [path] : [];
  });
}

// Finds template literals (with nested ${ } and nested templates) and returns { text, start }.
function templates(code) {
  const out = [];
  for (let i = 0; i < code.length; i++) {
    if (code[i] === "/" && code[i + 1] === "/") { while (i < code.length && code[i] !== "\n") i++; continue; }
    if (code[i] === "/" && code[i + 1] === "*") { i = code.indexOf("*/", i + 2); if (i < 0) break; i++; continue; }
    if (code[i] === '"' || code[i] === "'") {
      const q = code[i]; i++;
      while (i < code.length && code[i] !== q && code[i] !== "\n") { if (code[i] === "\\") i++; i++; }
      continue;
    }
    if (code[i] === "`") {
      const end = endOfTemplate(code, i);
      out.push({ text: code.slice(i + 1, end), start: i });
      i = end;
    }
  }
  return out;
}

function endOfTemplate(code, open) {
  let i = open + 1;
  while (i < code.length && code[i] !== "`") {
    if (code[i] === "\\") { i += 2; continue; }
    if (code[i] === "$" && code[i + 1] === "{") {
      let depth = 1; i += 2;
      while (i < code.length && depth > 0) {
        if (code[i] === "`") { i = endOfTemplate(code, i) + 1; continue; }
        if (code[i] === '"' || code[i] === "'") {
          const q = code[i]; i++;
          while (i < code.length && code[i] !== q) { if (code[i] === "\\") i++; i++; }
        } else if (code[i] === "{") depth++;
        else if (code[i] === "}") depth--;
        i++;
      }
      continue;
    }
    i++;
  }
  return i;
}

// A conditional such as `${on ? " ring-2" : ""}` whose every non-empty result starts (or ends) with a space is
// safe on that side, so the marker gets a space there; any other interpolation is a bare marker.
function edges(expression) {
  const MARK = "\u0001";
  if (!/[?]|&&/.test(expression)) return MARK;
  const pieces = [...expression.matchAll(/"([^"]*)"|'([^']*)'|`([^`$]*)/g)].map((m) => m[1] ?? m[2] ?? m[3]).filter((x) => x !== "");
  if (!pieces.length) return MARK;
  const lead = pieces.every((x) => /^\s/.test(x)); const trail = pieces.every((x) => /\s$/.test(x));
  return `${lead ? " " : ""}${MARK}${trail ? " " : ""}`;
}

// Static parts of the template with every ${...} replaced by a marker, to judge "is this a class string".
function staticParts(text) {
  let out = ""; let i = 0;
  while (i < text.length) {
    if (text[i] === "$" && text[i + 1] === "{") {
      let depth = 1; i += 2; const begin = i;
      while (i < text.length && depth > 0) { if (text[i] === "{") depth++; else if (text[i] === "}") depth--; i++; }
      out += edges(text.slice(begin, i - 1));
    } else out += text[i++];
  }
  return out;
}

const TAILWINDISH = /(^|\s)(?:[a-z0-9-]+:)*(?:-?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h|min-w|max-w|min-h|max-h|gap|space-x|space-y|text|bg|border|rounded|flex|grid|col|row|items|justify|font|leading|overflow|opacity|shadow|ring|z|top|left|right|bottom|inset|order)-[A-Za-z0-9\[]|flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|truncate|underline|uppercase|italic)(?=\s|\u0001|$)/;

export function scanSource(code, label = "source") {
  const found = [];
  const lineOf = (pos) => code.slice(0, pos).split("\n").length;
  for (const { text, start } of templates(code)) {
    const flat = staticParts(text);
    if (!TAILWINDISH.test(flat)) continue; // not a class string
    const line = lineOf(start);
    if (flat.includes("\u0001\u0001")) found.push(`${label}:${line} a: two interpolations stuck together`);
    const touch = /[A-Za-z0-9\]:/-]\u0001|\u0001[A-Za-z0-9[:/-]/;
    if (touch.test(flat)) found.push(`${label}:${line} b: interpolation touches a class word`);
  }
  // c. string piece ending in a class prefix and joined with +
  const lines = code.split("\n");
  lines.forEach((text, index) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(text)) return;
    const m = text.match(/["']([^"'\n]*\s)?((?:[a-z0-9]+:)*-?[a-z]+(?:-[a-z0-9]+)*[-:])["']\s*\+/);
    if (m && /(px|py|pt|pb|pl|pr|p|m|mx|my|w|h|gap|text|bg|border|rounded|grid-cols|col-span|flex|items|justify|font|hover|focus|sm|md|lg|xl)[-:]["']\s*\+/.test(text)) found.push(`${label}:${index + 1} c: class prefix joined with +`);
  });
  return found;
}

test("no class string joins two classes or builds a class from pieces", () => {
  const found = [];
  for (const file of sourceFiles(src)) {
    const label = relative(root, file).replaceAll("\\", "/");
    for (const hit of scanSource(readFileSync(file, "utf8"), label)) {
      const key = hit.split(" ")[0];
      if (!ALLOW[key]) found.push(hit);
    }
  }
  assert.deepEqual(found, [], "put a space between interpolations, or allow-list the line with a reason at the top of this file");
});

test("self-test: a joined class is reported, a spaced one is not", () => {
  assert.equal(scanSource("const c = `flex overflow-y-auto${side}`;").length, 1);
  assert.equal(scanSource("const c = `flex overflow-y-auto ${side}`;").length, 0);
  assert.equal(scanSource("const c = `flex ${a}${b}`;").length > 0, true);
  assert.equal(scanSource('const c = "px-" + size;').length, 1);
});
