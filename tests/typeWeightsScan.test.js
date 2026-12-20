import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { TYPE_WEIGHTS } from "../src/pos/theme.js";
import { BARE_WEIGHT } from "./helpers/weights.js";

// Type weights (approved 1 Dec 2026): the roles are the only weights. No source file uses a bare weight
// class (font-bold, font-extrabold, ...), in any variant, or a numeric inline fontWeight; the @theme
// tokens in src/styles.css equal TYPE_WEIGHTS in src/pos/theme.js, and nothing is 800 or 900.

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(jsx?|mjs)$/.test(name) ? [path] : [];
  });
}

test("no bare weight class and no numeric inline font weight in src", () => {
  const found = [];
  for (const file of sourceFiles(src)) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const token of line.split(/[\s"'`{}]+/)) {
        if (BARE_WEIGHT.test(` ${token.replace(/!$/, "")} `)) found.push(`${relative(root, file)}:${index + 1} ${token}`);
      }
      if (/fontWeight:\s*["']?\d/.test(line)) found.push(`${relative(root, file)}:${index + 1} numeric fontWeight`);
    });
  }
  assert.deepEqual(found, [], "use a role token (font-title, font-button, font-name, font-amount, font-amount-big, font-body, font-input) or TYPE_WEIGHTS");
});

// Error lines take the name weight (decided 10 Dec 2026), notice body text stays body. An error line is a
// role="alert" element (or a phone or sign-in error) drawn in the error colours (status-red or status-error).
test("error lines use the name weight, not body", () => {
  const found = [];
  for (const file of sourceFiles(src)) {
    readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
      const errorElement = /(role="alert"|data-auth-error|data-phone-error)[^>]*(text-(rose|status-red)-9\d\d|text-status-error|text-\[#B91C1C\])/.test(line);
      if (errorElement && /\bfont-body\b/.test(line)) found.push(`${relative(root, file)}:${index + 1}`);
    });
  }
  assert.deepEqual(found, [], "error lines take font-name");
});

test("the @theme weight tokens equal TYPE_WEIGHTS, and none is above 700", () => {
  const css = readFileSync(join(src, "styles.css"), "utf8");
  const tokens = Object.fromEntries([...css.matchAll(/--font-weight-([a-z-]+):\s*(\d+)/g)].map(([, name, value]) => [name, Number(value)]));
  assert.deepEqual(tokens, {
    title: TYPE_WEIGHTS.title, button: TYPE_WEIGHTS.button, name: TYPE_WEIGHTS.name, amount: TYPE_WEIGHTS.amount,
    "amount-big": TYPE_WEIGHTS.amountBig, body: TYPE_WEIGHTS.body, input: TYPE_WEIGHTS.input
  });
  assert.deepEqual(TYPE_WEIGHTS, { title: 700, button: 600, name: 500, amount: 600, amountBig: 700, body: 400, input: 500 });
  for (const value of Object.values(TYPE_WEIGHTS)) assert.ok(value <= 700, `${value} is not above 700`);
  assert.match(css, /font-synthesis:\s*none/, "font-synthesis stays none");
});
