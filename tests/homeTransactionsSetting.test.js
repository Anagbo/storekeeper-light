import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { devHomeTransactions, homeTransactionsPlacement, resolveHomeTransactions, setHomeTransactionsPlacement } from "../src/config/homeTransactions.js";

// rules_global.home_layout points 5 and 6: VITE_HOME_TRANSACTIONS, the development switch ?homeTransactions=, and a
// production build that does not have the switch. Same checks as saleStripSetting.test.js.

const phone = () => {
  const kept = new Map();
  const localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  return { kept, at: (search, built) => devHomeTransactions({ location: { search }, localStorage }, built) };
};
const UNKNOWN = ["top", "ROW", "Latest", " row", "", "toString", "1", "card"];

test("row and latest are themselves; anything else or nothing is row", () => {
  assert.equal(resolveHomeTransactions("row"), "row");
  assert.equal(resolveHomeTransactions("latest"), "latest");
  for (const value of [...UNKNOWN, undefined, null, 0, ["latest"]]) assert.equal(resolveHomeTransactions(value), "row", String(value));
  assert.equal(homeTransactionsPlacement(), "row", "no setting: row");
  setHomeTransactionsPlacement("latest");
  assert.equal(homeTransactionsPlacement(), "latest");
  setHomeTransactionsPlacement("middle");
  assert.equal(homeTransactionsPlacement(), "row");
});

test("?homeTransactions=row or latest picks the placement and it stays after a reload without it", () => {
  for (const key of ["row", "latest"]) {
    const { at, kept } = phone();
    const other = key === "row" ? "latest" : "row";
    assert.equal(at(`?homeTransactions=${key}`, other), key);
    assert.deepEqual([...kept], [["dev.homeTransactions", key]]);
    assert.equal(at("", other), key, "after a reload");
  }
});

test("an unknown value shows row and remembers nothing; an unknown kept value is ignored", () => {
  const { at, kept } = phone();
  for (const key of UNKNOWN) assert.equal(at(`?homeTransactions=${key}`, "latest"), "row", key);
  assert.equal(kept.size, 0);
  kept.set("dev.homeTransactions", "middle");
  assert.equal(at("", "latest"), "latest");
});

test("without storage the address still works", () => {
  const blocked = (search) => devHomeTransactions({ location: { search }, get localStorage() { throw new Error("blocked"); } }, "row");
  assert.equal(blocked("?homeTransactions=latest"), "latest");
  assert.equal(blocked(""), "row");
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
      "import.meta.env": JSON.stringify({ DEV: dev, PROD: !dev, VITE_HOME_TRANSACTIONS: "latest" })
    }
  });
  return outputFiles[0].text;
}

test("a production build does not have the switch: no address and no storage is read for the placement", async () => {
  const [production, development] = await Promise.all([start(false), start(true)]);
  assert.ok(development.includes("dev.homeTransactions") && /\.get\("homeTransactions"\)/.test(development), "the check sees the switch in development");
  assert.ok(!production.includes("dev.homeTransactions"), "dev.homeTransactions is not in production");
  assert.doesNotMatch(production, /\.get\("homeTransactions"\)/);
});
