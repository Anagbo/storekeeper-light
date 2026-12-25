import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { devSaleStrip, resolveSaleStrip, saleStripPlacement, setSaleStripPlacement } from "../src/config/saleStrip.js";

// rules_global.sale_strip_placement: VITE_SALE_STRIP, the development switch ?saleStrip=, and a production build
// that does not have the switch.

const phone = () => {
  const kept = new Map();
  const localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  return { kept, at: (search, built) => devSaleStrip({ location: { search }, localStorage }, built) };
};
const UNKNOWN = ["left", "TOP", "Bottom", " top", "", "toString", "1"];

test("top and bottom are themselves; anything else or nothing is bottom", () => {
  assert.equal(resolveSaleStrip("top"), "top");
  assert.equal(resolveSaleStrip("bottom"), "bottom");
  for (const value of [...UNKNOWN, undefined, null, 0, ["top"]]) assert.equal(resolveSaleStrip(value), "bottom", String(value));
  assert.equal(saleStripPlacement(), "bottom", "no setting: bottom");
  setSaleStripPlacement("top");
  assert.equal(saleStripPlacement(), "top");
  setSaleStripPlacement("middle");
  assert.equal(saleStripPlacement(), "bottom");
});

test("?saleStrip=top or bottom picks the placement and it stays after a reload without it", () => {
  for (const key of ["top", "bottom"]) {
    const { at, kept } = phone();
    const other = key === "top" ? "bottom" : "top";
    assert.equal(at(`?saleStrip=${key}`, other), key);
    assert.deepEqual([...kept], [["dev.saleStrip", key]]);
    assert.equal(at("", other), key, "after a reload");
  }
});

test("an unknown value shows bottom and remembers nothing; an unknown kept value is ignored", () => {
  const { at, kept } = phone();
  for (const key of UNKNOWN) assert.equal(at(`?saleStrip=${key}`, "top"), "bottom", key);
  assert.equal(kept.size, 0);
  kept.set("dev.saleStrip", "middle");
  assert.equal(at("", "top"), "top");
});

test("without storage the address still works", () => {
  const blocked = (search) => devSaleStrip({ location: { search }, get localStorage() { throw new Error("blocked"); } }, "bottom");
  assert.equal(blocked("?saleStrip=top"), "top");
  assert.equal(blocked(""), "bottom");
});

// The app's real start, built as Vite does it (the same constants put in, dead code dropped).
async function start(dev) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/main.jsx", import.meta.url))],
    bundle: true, write: false, minify: true, format: "esm", platform: "browser", jsx: "automatic", logLevel: "silent",
    loader: { ".js": "jsx", ".css": "empty", ".ttf": "dataurl" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.DEV": String(dev),
      "import.meta.env.PROD": String(!dev),
      "import.meta.env": JSON.stringify({ DEV: dev, PROD: !dev, VITE_SALE_STRIP: "top" })
    }
  });
  return outputFiles[0].text;
}

test("a production build does not have the switch: no address and no storage is read for the placement", async () => {
  const [production, development] = await Promise.all([start(false), start(true)]);
  assert.ok(development.includes("dev.saleStrip") && /\.get\("saleStrip"\)/.test(development), "the check sees the switch in development");
  assert.ok(!production.includes("dev.saleStrip"), "dev.saleStrip is not in production");
  assert.doesNotMatch(production, /\.get\("saleStrip"\)/);
});
