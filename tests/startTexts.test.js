import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The texts are in two files (weight run 2, 29 Dec 2026): src/pos/startTexts.js has what the first load can show, and
// src/pos/i18n.js the rest, which comes with the screens that are loaded when they are opened. A text the first load
// uses must be in the first file, or posText throws; a text it does not use would only make the start heavier.
const root = fileURLToPath(new URL("..", import.meta.url));
const pathOf = (file) => relative(root, file).replaceAll("\\", "/");

// What App.jsx asks for at every start (START_UP in scripts/check-weight.mjs), and the entry itself.
const STARTS = ["src/main.jsx", "src/pos/PosApp.jsx", "src/pos/ShopPalette.jsx", "src/sync/startUp.js"];
const TEXT_FILES = ["src/pos/startTexts.js", "src/pos/i18n.js"];

// Every file of src that comes with the first load: the static imports, followed from the starts.
const firstLoad = () => comesWith(STARTS.map((file) => join(root, file)));

function comesWith(starts) {
  const found = new Set();
  const add = (file) => {
    if (found.has(file) || !existsSync(file) || !/\.jsx?$/.test(file)) return;
    found.add(file);
    const code = readFileSync(file, "utf8");
    for (const [, path] of code.matchAll(/(?:\bfrom|\bimport)\s*"(\.{1,2}\/[^"]+)"/g)) add(resolve(dirname(file), path));
  };
  starts.forEach(add);
  return [...found];
}

const keysOf = (file) => (existsSync(join(root, file)) ? [...readFileSync(join(root, file), "utf8").matchAll(/^\s*"([\w.-]+)":/gm)].map(([, key]) => key) : []);

const files = firstLoad();
const code = files.filter((file) => !TEXT_FILES.includes(pathOf(file))).map((file) => readFileSync(file, "utf8")).join("\n");
// A key made in the code: t(`localRecords.${name}One`). Every key with that beginning counts as used.
const made = [...new Set([...code.matchAll(/`([a-zA-Z]+(?:\.[a-zA-Z]+)*\.[a-zA-Z]*)\$\{/g)].map(([, start]) => start))];
const usedAtStart = (key) => code.includes(`"${key}"`) || code.includes(`\`${key}\``) || made.some((start) => key.startsWith(start));

test("the first load is followed as far as Sell, its strip and Home, and stops before what is asked for after it", () => {
  const paths = files.map(pathOf);
  for (const path of ["src/App.jsx", "src/pos/SellWithItems.jsx", "src/pos/ReviewAndPay.jsx", "src/pos/SaleStrip.jsx", "src/pos/Home.jsx", "src/pos/WhoIsSelling.jsx"]) assert.ok(paths.includes(path), path);
  // saleGroup.js: weight run of 31 Dec 2026.
  for (const path of ["src/pos/OwnerLock.jsx", "src/pos/SaleRecorded.jsx", "src/pos/SplitPayment.jsx", "src/pos/MoMoScreens.jsx", "src/pos/SellerPin.jsx"]) assert.ok(!paths.includes(path), path);
});

test("no file of the first load brings the texts of the other screens", () => {
  const wrong = files.filter((file) => /"(?:\.{1,2}\/)+(?:pos\/)?i18n\.js"/.test(readFileSync(file, "utf8"))).map(pathOf);
  assert.ok(wrong.length === 0, `import startTexts.js in:\n${wrong.join("\n")}`);
});

test("every text the first load uses is in startTexts.js", () => {
  const wrong = keysOf("src/pos/i18n.js").filter(usedAtStart);
  assert.ok(wrong.length === 0, `move to startTexts.js:\n${wrong.join("\n")}`);
});

test("startTexts.js has no text that only the later screens use", () => {
  const wrong = keysOf("src/pos/startTexts.js").filter((key) => !usedAtStart(key));
  assert.ok(wrong.length === 0, `move to i18n.js:\n${wrong.join("\n")}`);
});

// A later screen may hand a key to a part of the first load (Sign in gives AuthForm its refusal texts), so it must bring
// the later texts itself, also when it calls posText nowhere.
test("a later screen that names a later text brings i18n.js with it", () => {
  const later = keysOf("src/pos/i18n.js");
  const wrong = readdirSync(join(root, "src"), { recursive: true }).map((name) => join(root, "src", String(name)))
    .filter((file) => /\.jsx?$/.test(file) && !files.includes(file) && !TEXT_FILES.includes(pathOf(file)))
    .filter((file) => { const own = readFileSync(file, "utf8"); return later.some((key) => own.includes(`"${key}"`)); })
    .filter((file) => !comesWith([file]).some((path) => pathOf(path) === "src/pos/i18n.js")).map(pathOf);
  assert.ok(wrong.length === 0, `import i18n.js in:\n${wrong.join("\n")}`);
});

test("no key is in both files", () => {
  const first = new Set(keysOf("src/pos/startTexts.js"));
  assert.deepEqual(keysOf("src/pos/i18n.js").filter((key) => first.has(key)), []);
});
