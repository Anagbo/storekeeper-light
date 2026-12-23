import assert from "node:assert/strict";
import { test } from "node:test";
import { askedFor, filesBeforeSell, problemsOf, staticImports, workerList } from "../scripts/check-weight.mjs";

// npm run weight (scripts/check-weight.mjs) follows the real imports of the built files. Small made-up builds here.
const SELL = `"data-sell-tiles-toggle" "data-sale-strip" "data-tab-bar"`;
const BUILD = new Map([
  ["index-AAAAAAAA.js", `import{a}from"./shared-BBBBBBBB.js";const p=()=>import("./PosApp-CCCCCCCC.js"),q=()=>import("./ShopPalette-DDDDDDDD.js"),s=()=>import("./startUp-EEEEEEEE.js"),r=()=>import("./Rare-FFFFFFFF.js")`],
  ["shared-BBBBBBBB.js", `export const a=1`],
  ["PosApp-CCCCCCCC.js", `import"./deep-GGGGGGGG.js";${SELL};const w=()=>import("./WhatSells-HHHHHHHH.js")`],
  ["ShopPalette-DDDDDDDD.js", ""],
  ["startUp-EEEEEEEE.js", ""],
  ["Rare-FFFFFFFF.js", ""],
  ["deep-GGGGGGGG.js", ""],
  ["WhatSells-HHHHHHHH.js", ""]
]);

test("the files before Sell: what is imported at the top, and what the start asks for; not a screen loaded later", () => {
  assert.deepEqual(staticImports(BUILD.get("index-AAAAAAAA.js")), ["shared-BBBBBBBB.js"]);
  assert.deepEqual(askedFor(BUILD.get("PosApp-CCCCCCCC.js")), ["WhatSells-HHHHHHHH.js"]);
  assert.deepEqual(filesBeforeSell("index-AAAAAAAA.js", BUILD).sort(), [
    "PosApp-CCCCCCCC.js", "ShopPalette-DDDDDDDD.js", "deep-GGGGGGGG.js", "index-AAAAAAAA.js", "shared-BBBBBBBB.js", "startUp-EEEEEEEE.js"
  ]);
});

test("an out-of-date list is an error, not a small number", () => {
  assert.throws(() => filesBeforeSell("index-AAAAAAAA.js", BUILD, ["PosApp", "Gone"]), /no longer asks for Gone/);
  const lazySell = new Map(BUILD).set("PosApp-CCCCCCCC.js", `import("./Sell-IIIIIIII.js")`);
  assert.throws(() => filesBeforeSell("index-AAAAAAAA.js", lazySell), /Sell \(data-sell-tiles-toggle\) is not in the files/);
});

test("the service worker's list: both ways of writing it, and a file kept only when it is asked for", () => {
  assert.deepEqual(workerList(`x([{"revision":null,"url":"assets/a.js"},{revision:"1",url:"index.html"},{revision:null,url:"assets/exceljs.js",onDemand:!0}])`), [
    { url: "assets/a.js", onDemand: false }, { url: "index.html", onDemand: false }, { url: "assets/exceljs.js", onDemand: true }
  ]);
});

test("each limit is said by name; the spreadsheet library may be bigger, but not on every phone", () => {
  const heavy = {
    entry: { file: "index.js", bytes: 201_000 },
    before: [{ bytes: 201_000 }, { bytes: 100_000 }],
    chunks: [{ file: "index.js", bytes: 201_000 }, { file: "exceljs.min.js", bytes: 271_000 }, { file: "PosApp.js", bytes: 101_000 }],
    fonts: [{ bytes: 61_000, preloaded: true }, { bytes: 85_000, preloaded: false }],
    precache: { library: true }
  };
  assert.deepEqual(problemsOf(heavy, { entry: 200, beforeSell: 300, chunk: 100, sellFonts: 60 }).map((line) => line.split(":")[0]), [
    "The entry chunk", "All JavaScript before Sell can show", "Chunk PosApp.js", "The fonts loaded for Sell", "The spreadsheet library is in the list every phone downloads (precache)"
  ]);
});
