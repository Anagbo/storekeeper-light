import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// OLDER PHONES (28 Dec 2026, the owner's Huawei nova, Chrome 112): a browser before Chrome 133 gives every <button>
// align-items: flex-start of its own. A button that is itself a flex column and sets no items-* shrinks each line to
// its words there, so what justify-between sends to the right stays at the left (24's Sale rows). Such a button either
// says items-* itself or keeps one full-width child that carries the column. Every <button> in src is read.
const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => name.endsWith(".jsx")).sort();

// The text from `start` to the first `end` outside every {…}: a ">" of an arrow function in an attribute is inside.
function upTo(source, start, end) {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") depth -= 1;
    if (depth === 0 && source[i] === end && i > start) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

// The class words a className can carry: its own, and those of the string constants of the file that it names.
function classWords(expression, constants, seen = new Set()) {
  let text = expression;
  for (const [name, value] of constants) {
    if (!seen.has(name) && new RegExp(`(?<![\\w.-])${name}(?![\\w-])`).test(expression)) {
      seen.add(name);
      text += ` ${classWords(value, constants, seen).join(" ")}`;
    }
  }
  return text.split(/[\s"'`{}()?]+/).filter(Boolean).map((word) => word.replace(/!$/, "").split(":").pop());
}

// Column buttons that are safe as they are, each by words of its own tag: the two Undo buttons take items-center from
// their imported base look; the Sell pill's tap area holds one empty span, sized by its own content either way.
const SAFE = ["data-sale-undo", "data-stock-undo", "data-tile-less"];

function columnButtons(source) {
  const constants = new Map([...source.matchAll(/const ([A-Za-z_]\w*) = (["`])((?:(?!\2)[^\n])*)\2/g)].map((m) => [m[1], m[3]]));
  const found = [];
  for (const match of source.matchAll(/<button(?=[\s>])/g)) {
    const tag = upTo(source, match.index, ">");
    const at = tag.indexOf("className=");
    if (at < 0 || SAFE.some((word) => tag.includes(word))) continue;
    const value = at + "className=".length;
    const expression = tag[value] === "{" ? upTo(tag, value, "}") : tag.slice(value, tag.indexOf("\"", value + 1) + 1);
    const words = classWords(expression, constants);
    if (words.includes("flex-col") && !words.some((word) => word.startsWith("items-") || word.startsWith("place-items-"))) {
      found.push(source.slice(0, match.index).split("\n").length);
    }
  }
  return found;
}

test("the scan reads a column button, its constants and an arrow function in its tag", () => {
  assert.deepEqual(columnButtons(`<button onClick={() => go(1)} className={\`flex flex-col \${TINT}\`}>a</button>`), [1]);
  assert.deepEqual(columnButtons(`const frame = "flex w-full flex-col";\n<button className={frame}>a</button>`), [2]);
  assert.deepEqual(columnButtons(`<button onClick={() => go(1)} className="flex flex-col items-center">a</button>`), []);
  assert.deepEqual(columnButtons(`<button className="flex min-h-14 w-full"><div className="flex w-full flex-col">a</div></button>`), []);
});

test("the two Undo buttons' base looks are items-center", () => {
  const strip = readFileSync(new URL("pos/SaleStrip.jsx", SRC), "utf8");
  for (const name of ["BUTTON", "STRIP_BUTTON"]) assert.match(strip, new RegExp(`const ${name} ?= ?\`[^\`]*\\bitems-center\\b`), name);
});

test("no <button> is a flex column that leaves items-* to the browser", () => {
  const places = files.flatMap((name) => columnButtons(readFileSync(new URL(name, SRC), "utf8")).map((line) => `src/${name}:${line}`));
  assert.deepEqual(places, []);
});
