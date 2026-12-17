// Splits the test files into two tiers by what they import (followed through tests/helpers):
//   slow: the full-app harness (posAppHarness), a payment sweep (paymentSweeps, screenSweep),
//         or a real browser (withEdgeApp in edgeApp.js, and browserLayout.js that it launches with).
//   fast: every other test file under tests/.
// Usage: node scripts/tier-lists.mjs fast|slow|slow-node|edge [--list] [--edge-concurrency 2] [--concurrency 4] [--max-mem 85]
//   (npm run test:fast / npm run test:slow). Runs through scripts/run-pool.mjs: one process per file,
//   fast and plain-Node slow files 4 at a time, real-browser (edge) files 2 at a time, a memory guard.
//   slow = slow-node, then edge. npm test and the delta check still run everything.
// With no tier argument it does nothing: `node --test` with no file list also picks this file up
// (it matches test-*.mjs), and it must pass there as an empty file.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
const testsDir = join(root, "tests");

export const SLOW_HELPERS = ["posAppHarness.js", "paymentSweeps.js", "screenSweep.js", "edgeApp.js", "browserLayout.js"]
  .map((name) => join(testsDir, "helpers", name));

const IMPORT = /(?:\bimport\s*(?:[\w*{}\s,$]+\s*from\s*)?|\bexport\s*[\w*{}\s,$]+\s*from\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;

// Relative imports of a file that stay inside tests/ (src/ never imports a test helper).
function localImports(file) {
  const source = readFileSync(file, "utf8");
  const found = [];
  for (const match of source.matchAll(IMPORT)) {
    const specifier = match[1];
    if (!specifier.startsWith(".")) continue;
    const target = resolve(dirname(file), specifier);
    if (target.startsWith(testsDir + sep)) found.push(target);
  }
  return found;
}

// Every test file under tests/, as repo-relative paths with forward slashes.
export function testFiles(dir = testsDir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...testFiles(path));
    else if (entry.name.endsWith(".test.js")) files.push(path);
  }
  return dir === testsDir ? files.map(toRepoPath).sort() : files;
}

const toRepoPath = (path) => relative(root, path).split(sep).join("/");

// "slow" when the file reaches a slow helper through its imports, otherwise "fast".
export function tierOf(repoPath) {
  const seen = new Set();
  const stack = [join(root, repoPath)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (SLOW_HELPERS.includes(file)) return "slow";
    let imports;
    try {
      imports = localImports(file);
    } catch {
      continue;
    }
    stack.push(...imports);
  }
  return "fast";
}

export function tiers() {
  const result = { fast: [], slow: [] };
  for (const file of testFiles()) result[tierOf(file)].push(file);
  return result;
}

// Inside the slow tier: "edge" when the file reaches a real browser (edgeApp.js or browserLayout.js).
const EDGE_HELPERS = SLOW_HELPERS.filter((file) => file.endsWith("edgeApp.js") || file.endsWith("browserLayout.js"));
export function isEdge(repoPath) {
  const seen = new Set();
  const stack = [join(root, repoPath)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (EDGE_HELPERS.includes(file)) return true;
    try {
      stack.push(...localImports(file));
    } catch { /* not a readable file */ }
  }
  return false;
}

// Concurrency per part (test-speed-report 17/12/2026): plain Node files 4 (memory 80-82%), real browser 2
// (each file as fast as alone); --edge-concurrency N changes the browser part only.
export const CONCURRENCY = { node: 4, edge: 2 };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tier = process.argv[2];
  if (["fast", "slow", "slow-node", "edge"].includes(tier)) {
    const { runPool, parseOptions } = await import("./run-pool.mjs");
    const { options } = parseOptions(process.argv.slice(3).filter((arg) => arg !== "--list"));
    const { fast, slow } = tiers();
    const parts = {
      fast: [["fast", fast, CONCURRENCY.node]],
      slow: [["slow-node", slow.filter((file) => !isEdge(file)), CONCURRENCY.node], ["edge", slow.filter(isEdge), options.edgeConcurrency ?? CONCURRENCY.edge]],
      "slow-node": [["slow-node", slow.filter((file) => !isEdge(file)), CONCURRENCY.node]],
      edge: [["edge", slow.filter(isEdge), options.edgeConcurrency ?? CONCURRENCY.edge]]
    }[tier];
    if (process.argv.includes("--list")) {
      console.log(parts.flatMap(([, files]) => files).join("\n"));
    } else {
      let ok = true;
      for (const [label, files, concurrency] of parts) {
        const result = await runPool(files, { ...options, label, concurrency: label === "edge" ? concurrency : options.concurrency ?? concurrency });
        ok &&= result.ok;
      }
      process.exit(ok ? 0 : 1);
    }
  }
}
