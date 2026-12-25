import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { ALLOW } from "./listLimitAllowList.js";

// rules_global.list_limit: every list that is drawn with .map() is either limited (the shared LimitedList or ListCard)
// or named in listLimitAllowList.js with the reason it stays whole. A new list fails here until it is one of the two.

const DIR = new URL("../src/pos/", import.meta.url);

// The expression in front of the .map( at `at`: back to the first opening bracket, comma or operator of its own level.
function receiver(code, at) {
  let depth = 0;
  let from = at;
  while (from > 0) {
    const c = code[from - 1];
    if (c === ")" || c === "]" || c === "}") depth += 1;
    else if (c === "(" || c === "[" || c === "{") {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && (",;=:\n>".includes(c) || (c === "?" && code[from] !== ".") || (c === "&" && code[from - 2] === "&"))) break;
    from -= 1;
  }
  return code.slice(from, at).trim().replace(/^(return |\.\.\.)/, "").replace(/\?$/, "");
}

// Every .map( whose callback draws elements.
function drawnLists(code) {
  const found = [];
  for (let at = code.indexOf(".map("); at >= 0; at = code.indexOf(".map(", at + 1)) {
    let depth = 0;
    let end = at + 4;
    for (; end < code.length; end += 1) {
      if (code[end] === "(") depth += 1;
      else if (code[end] === ")" && (depth -= 1) === 0) break;
    }
    const callback = code.slice(at + 5, end);
    // Rows handed over as data (StripTable, rules_global.strips) are drawn too, whether a cell is an element or a word.
    const asData = /<StripTable\b(?:(?!\/>)[^])*\brows=\{[\w.?]*$/.test(code.slice(Math.max(0, at - 1500), at));
    if (!asData && !/<[A-Za-z>]/.test(callback) && !/^\s*(renderItem|digitKey|chipButton|tile)\b/.test(callback)) continue;
    found.push({ name: receiver(code, at), before: code.slice(Math.max(0, at - 200), at) });
  }
  return found;
}

const files = readdirSync(DIR).filter((file) => file.endsWith(".jsx"));
const read = (file) => readFileSync(new URL(file, DIR), "utf8").replace(/\r\n/g, "\n");

test("every drawn list is limited or allow-listed with a reason", () => {
  const loose = [];
  const used = new Set();
  for (const file of files) {
    const code = read(file);
    for (const { name, before } of drawnLists(code)) {
      const key = `${file} ${name}`;
      // The shared part's rows, or the rows handed to ListCard (which limits them).
      if (name === "shownRows") continue;
      // A list written out in the code is a fixed set: choices, filters, loading placeholders.
      if (name.startsWith("[") || name === "") continue;
      if (/\bListCard\b/.test(code) && /(rows=\{|rows: |groups=\{)[\w.?]*$/.test(before)) continue;
      if (key in ALLOW) used.add(key);
      else loose.push(key);
    }
  }
  assert.deepEqual(loose, [], "limit the list (LimitedList) or add it to tests/listLimitAllowList.js with the reason");
  assert.deepEqual(Object.keys(ALLOW).filter((key) => !used.has(key)), [], "allow-list entries with no list any more");
});

test("shownRows comes only from LimitedList, and the transaction tables are cut by their callers", () => {
  for (const file of files) {
    const code = read(file);
    if (/\bshownRows\.map\(/.test(code)) assert.match(code, /<LimitedList rows=\{/, `${file}: shownRows without LimitedList`);
    for (const [, rows] of code.matchAll(/<TransactionTable\b[^\n]*? rows=\{([^}]*)\}/g)) {
      assert.match(rows, /^(shownRows|rows\.slice\(0, HOME_TABLE_ROWS\))$/, `${file}: a transaction table with all its rows`);
    }
  }
});
