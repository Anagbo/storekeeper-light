// Loads a real .jsx screen for a test: esbuild compiles it (and its imports) with React and
// dexie-react-hooks swapped for tests/helpers/reactShim.js. Nothing is written to disk.
import { build } from "esbuild";import { fileURLToPath } from "node:url";

const shimPath = fileURLToPath(new URL("./reactShim.js", import.meta.url));
// In-process only: one compile per (absolute path, env) for the life of this test file's process.
// Nothing is kept on disk or between runs, so a stale compile can never hide a failing screen.
// `env` is the only build option that changes per call, so it is part of the key.
const cache = new Map();

// `env` sets import.meta.env for the compiled screen (for example a feature flag).
// `fresh`: any value not used before gives a new copy of the modules, so what the app keeps in memory is empty.
export async function loadJsx(repoPath, env = {}, fresh = "") {
  const entryPath = fileURLToPath(new URL(`../../${repoPath}`, import.meta.url));
  const cacheKey = `${entryPath}|${JSON.stringify(env)}|${fresh}`;
  if (!cache.has(cacheKey)) {
    cache.set(cacheKey, (async () => {
      const result = await build({
        entryPoints: [entryPath],
        bundle: true,
        write: false,
        format: "esm",
        platform: "node",
        jsx: "automatic",
        define: { "import.meta.env": JSON.stringify(env) },
        // App.jsx imports the theme stylesheet; these render tests draw no CSS.
        loader: { ".css": "empty", ".ttf": "dataurl" },
        logLevel: "silent",
        plugins: [{
          name: "react-shim",
          setup(context) {
            context.onResolve({ filter: /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom|dexie-react-hooks)$/ }, () => ({ path: shimPath }));
            // The spreadsheet library stays a file of its own, loaded only when it is asked for, as in the build.
            context.onResolve({ filter: /^exceljs$/ }, () => ({ path: import.meta.resolve("exceljs"), external: true }));
          }
        }]
      });
      const code = `${result.outputFiles[0].text}\n// ${fresh}`;
      return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    })());
  }
  return cache.get(cacheKey);
}

export { flushEffects, render, setLiveQuery } from "./reactShim.js";

// Every node in a rendered tree, depth first.
export function* walk(node) {
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child);
    return;
  }
  if (!node || typeof node !== "object") return;
  yield node;
  if ("rendered" in node) yield* walk(node.rendered);
  else yield* walk(node.props?.children);
}

// The visible text under a node.
export function textOf(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if ("rendered" in node) return textOf(node.rendered);
  return textOf(node.props?.children);
}

export function findComponent(tree, name) {
  for (const node of walk(tree)) if (typeof node.type === "function" && node.type.name === name) return node;
  return null;
}

// What a screen reader calls a node: its aria-label, or else its text without the aria-hidden parts.
function nameOf(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nameOf).join("");
  const hidden = node.props?.["aria-hidden"];
  if (hidden === true || hidden === "true") return "";
  if (node.props?.["aria-label"]) return node.props["aria-label"];
  if ("rendered" in node) return nameOf(node.rendered);
  return nameOf(node.props?.children);
}

// The innermost button (host element or Pos*Button component) whose accessible name, trimmed, is
// `label`. { substring: true } is for a button whose name also carries changing text (an amount, a
// person): it takes any button whose name includes `label`.
export function findButton(tree, label, { substring = false } = {}) {
  let found = null;
  for (const node of walk(tree)) {
    const isButton = node.type === "button" || (typeof node.type === "function" && /Button$/.test(node.type.name));
    if (!isButton) continue;
    const name = nameOf(node).trim();
    if (substring ? name.includes(label) : name === label) found = node;
  }
  return found;
}