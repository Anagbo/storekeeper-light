// How heavy the built app is: reads dist after `npm run build`, writes nothing, and ends with an error when a limit
// is passed. Usage: npm run weight (or: node scripts/check-weight.mjs [another build folder]).
// Sizes are gzipped, 1 kB = 1,000 bytes, as Vite prints them; fonts are as they are (woff2 is already packed).
//
// "All JavaScript before Sell can show" follows the real imports of the built files, never a list of file names:
//   1. index.html names the entry chunk;
//   2. every file a chunk imports at its top (import … from "./x.js") comes with it, and so on;
//   3. the entry also asks for some files with import(). START_UP names the three it asks for at every start, by
//      their source file (App.jsx); the hashed file is the one the entry chunk itself asks for. A name the entry no
//      longer asks for is an error, and so is a Sell that is not in what was found: then this list is out of date.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const START_UP = ["PosApp", "ShopPalette", "startUp"];
// Text only the code of Sell, its strip and the bottom bar has: proof that Sell is in the files counted above.
const SELL_MARKS = ["data-sell-tiles-toggle", "data-sale-strip", "data-tab-bar"];
// The spreadsheet library: the one chunk that may be bigger than the others.
export const LIBRARY = /^exceljs/;

// About 5 kB above what the build weighs (29 Dec 2026: entry 173, before Sell 274, PosApp 94), so that room is not lost
// unnoticed. Lower them again when the app gets lighter; never raise them.
export const LIMITS_KB = { entry: 178, beforeSell: 280, chunk: 99, sellFonts: 60 };

const kb = (bytes) => (bytes / 1000).toFixed(2);
const nameOf = (file) => basename(file).replace(/-[\w-]{8}\.js$/, "");
const matches = (code, pattern) => [...new Set([...code.matchAll(pattern)].map((match) => basename(match[1])))];
export const staticImports = (code) => matches(code, /\b(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g);
export const askedFor = (code) => matches(code, /\bimport\(\s*["'`](\.\/[^"'`]+\.js)["'`]/g);

// The files of the service worker's list: { url, onDemand } (src/sw.js keeps an onDemand one only when it is asked for).
export function workerList(worker) {
  return [...worker.matchAll(/\{([^{}]*\burl"?:\s*"([^"]+)"[^{}]*)\}/g)].map(([, entry, url]) => ({ url, onDemand: /onDemand"?:\s*(?:true|!0)/.test(entry) }));
}

// chunks: Map of file name → code. Returns the file names loaded before Sell can show.
export function filesBeforeSell(entry, chunks, startUp = START_UP) {
  const found = new Set();
  const add = (file) => {
    if (found.has(file)) return;
    if (!chunks.has(file)) throw new Error(`${file} is imported but is not in the build`);
    found.add(file);
    staticImports(chunks.get(file)).forEach(add);
  };
  add(entry);
  const asked = [...found].flatMap((file) => askedFor(chunks.get(file)));
  for (const name of startUp) {
    const file = asked.find((candidate) => nameOf(candidate) === name);
    if (!file) throw new Error(`the start no longer asks for ${name}: check START_UP against src/App.jsx`);
    add(file);
  }
  for (const mark of SELL_MARKS) {
    if (![...found].some((file) => chunks.get(file).includes(mark))) throw new Error(`Sell (${mark}) is not in the files counted before Sell: check START_UP`);
  }
  return [...found];
}

export function weigh(dist) {
  const assets = join(dist, "assets");
  if (!existsSync(join(dist, "index.html"))) throw new Error(`no build in ${dist}: run npm run build first`);
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const files = readdirSync(assets);
  const chunks = new Map(files.filter((file) => file.endsWith(".js")).map((file) => [file, readFileSync(join(assets, file), "utf8")]));
  const zipped = (file) => gzipSync(readFileSync(join(dist, file))).length;
  const raw = (file) => readFileSync(join(dist, file)).length;
  const sum = (list, size) => list.reduce((total, file) => total + size(file), 0);

  const entry = basename(html.match(/<script[^>]+src="([^"]+\.js)"/)[1]);
  const before = filesBeforeSell(entry, chunks);
  const listed = workerList(readFileSync(join(dist, "sw.js"), "utf8"));
  const everyPhone = listed.filter(({ onDemand }) => !onDemand).map(({ url }) => url);
  const onDemand = listed.filter((file) => file.onDemand).map(({ url }) => url);
  const fonts = files.filter((file) => file.endsWith(".woff2"));
  const preloaded = fonts.filter((file) => html.includes(file));
  return {
    entry: { file: entry, bytes: zipped(`assets/${entry}`) },
    before: before.map((file) => ({ file, bytes: zipped(`assets/${file}`) })),
    chunks: [...chunks.keys()].map((file) => ({ file, bytes: zipped(`assets/${file}`) })).sort((a, b) => b.bytes - a.bytes),
    css: files.filter((file) => file.endsWith(".css")).map((file) => ({ file, bytes: zipped(`assets/${file}`) })),
    fonts: fonts.map((file) => ({ file, bytes: raw(`assets/${file}`), preloaded: preloaded.includes(file) })),
    precache: { files: everyPhone.length, raw: sum(everyPhone, raw), bytes: sum(everyPhone, zipped), library: everyPhone.some((url) => LIBRARY.test(basename(url))) },
    onDemand: { files: onDemand.length, raw: sum(onDemand, raw), bytes: sum(onDemand, zipped) }
  };
}

const total = (list) => list.reduce((bytes, item) => bytes + item.bytes, 0);

// What is over its limit, in words.
export function problemsOf(weight, limits = LIMITS_KB) {
  const problems = [];
  const over = (what, bytes, limit) => { if (bytes > limit * 1000) problems.push(`${what}: ${kb(bytes)} kB, the limit is ${limit} kB`); };
  over("The entry chunk", weight.entry.bytes, limits.entry);
  over("All JavaScript before Sell can show", total(weight.before), limits.beforeSell);
  for (const { file, bytes } of weight.chunks) if (file !== weight.entry.file && !LIBRARY.test(file)) over(`Chunk ${file}`, bytes, limits.chunk);
  over("The fonts loaded for Sell", total(weight.fonts.filter(({ preloaded }) => preloaded)), limits.sellFonts);
  if (weight.precache.library) problems.push("The spreadsheet library is in the list every phone downloads (precache)");
  return problems;
}

function print(weight) {
  const row = (label, bytes, note = "") => console.log(`${kb(bytes).padStart(9)} kB  ${label}${note}`);
  row(`entry chunk (${weight.entry.file})`, weight.entry.bytes);
  row("all JavaScript before Sell can show:", total(weight.before));
  for (const { file, bytes } of weight.before) row(`  ${file}`, bytes);
  console.log("Every chunk:");
  for (const { file, bytes } of weight.chunks) row(`  ${file}`, bytes);
  console.log("CSS and fonts:");
  for (const { file, bytes } of weight.css) row(`  ${file}`, bytes);
  for (const { file, bytes, preloaded } of weight.fonts) row(`  ${file}`, bytes, preloaded ? "  (loaded at the start)" : "");
  console.log(`Offline list of every phone (precache): ${weight.precache.files} files, ${kb(weight.precache.raw)} kB, gzipped ${kb(weight.precache.bytes)} kB`);
  if (weight.onDemand.files) console.log(`Kept only on a phone that exports: ${weight.onDemand.files} file, ${kb(weight.onDemand.raw)} kB, gzipped ${kb(weight.onDemand.bytes)} kB`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const weight = weigh(resolve(process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url))));
  print(weight);
  const problems = problemsOf(weight);
  if (problems.length) {
    console.error(`\nTOO HEAVY\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("\nEvery limit is kept.");
}
