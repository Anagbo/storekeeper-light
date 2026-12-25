import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { applyPalette } from "../src/theme/applyPalette.js";
import { devPalette } from "../src/theme/devPalette.js";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";

// Palette run 4 item 2: the development switch ?palette=<key>, and a production build that does not have it.

const phone = () => {
  const kept = new Map();
  const localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  return { kept, at: (search, built) => devPalette({ location: { search }, localStorage }, built) };
};

test("?palette=<key> picks the palette and it stays after a reload without it", () => {
  for (const key of Object.keys(PALETTES).filter((name) => name !== "default")) {
    const { at, kept } = phone();
    assert.equal(at(`?palette=${key}`), key);
    assert.deepEqual([...kept], [["dev.palette", key]]);
    assert.equal(at(""), key, "after a reload");
  }
});

test("?palette=default clears it and shows the current look", () => {
  const { at, kept } = phone();
  at("?palette=mint");
  assert.equal(at("?palette=default", "teal"), "default");
  assert.equal(kept.size, 0);
  assert.equal(at("", "teal"), "teal", "afterwards the build's own palette again");
});

test("an unknown key shows the current look and remembers nothing; an unknown kept value is ignored", () => {
  const { at, kept } = phone();
  for (const key of ["pink", "MINT", "", "toString"]) assert.equal(at(`?palette=${key}`), "default", key);
  assert.equal(kept.size, 0);
  kept.set("dev.palette", "pink");
  assert.equal(at("", "teal"), "teal");
});

test("without storage the address still works", () => {
  const blocked = (search) => devPalette({ location: { search }, get localStorage() { throw new Error("blocked"); } }, "default");
  assert.equal(blocked("?palette=mint"), "mint");
  assert.equal(blocked(""), "default");
});

// <html> as applyPalette uses it; `other` is a style of someone else, which no palette may touch.
const fakePage = () => {
  const set = { other: "kept" };
  return { set, page: { style: { setProperty: (name, value) => { set[name] = value; }, removeProperty: (name) => { delete set[name]; } } } };
};

test("a palette sets its variables on the page, the default sets nothing", () => {
  const { set, page } = fakePage();
  applyPalette("default", page);
  assert.deepEqual(set, { other: "kept" });
  applyPalette("mint", page);
  assert.deepEqual(set, { other: "kept", ...paletteVariables("mint") });
});

test("default clears the palette that was on, and one preset after another leaves only the last one", () => {
  const { set, page } = fakePage();
  applyPalette("mint", page);
  applyPalette("default", page);
  assert.deepEqual(set, { other: "kept" }, "mint, then default");
  applyPalette("default", page);
  assert.deepEqual(set, { other: "kept" }, "default twice changes nothing");
  applyPalette("mint", page);
  applyPalette("teal", page);
  assert.deepEqual(set, { other: "kept", ...paletteVariables("teal") }, "mint, then teal");
  applyPalette("default", page);
  assert.deepEqual(set, { other: "kept" }, "teal, then default");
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
      "import.meta.env": JSON.stringify({ DEV: dev, PROD: !dev, VITE_PALETTE: "mint" })
    }
  });
  return outputFiles[0].text;
}

test("a production build has the palettes but not the switch: no address and no storage is read for a colour", async () => {
  const [production, development] = await Promise.all([start(false), start(true)]);
  assert.ok(development.includes("dev.palette") && /\.get\("palette"\)/.test(development), "the check sees the switch in development");
  assert.ok(production.includes("#9FD8BC"), "the presets are in the build");
  assert.ok(!production.includes("dev.palette"), "dev.palette is not in production");
  assert.doesNotMatch(production, /\.get\("palette"\)/);
});
