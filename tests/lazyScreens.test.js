import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// The screens that are not in the first load (src/pos/lazyScreens.jsx): a person who may not open one never asks for
// its file; one that does not arrive says so, with Try again, and the sale in progress stays; then it opens.
// The files are kept once loaded, so the tests that count what is asked for come first.

// The amber line a file that did not arrive ends in (the sign-in screens' own words).
const NOT_REACHED = /Could not reach the server\. Check your connection and try again\./;

// Every file asked for, by group; `refuse` makes the files of one group fail, `stall` makes them never answer.
function watchFiles(m) {
  const watch = { asked: [], refuse: null, stall: null };
  for (const [group, load] of Object.entries(m.screenLoaders)) {
    // No screen: fetched once for everybody, after the first screen (rules_global.new_version_message).
    if (group === "newVersion") continue;
    // What comes after Sell: also fetched for everybody, right after the first screen (saleGroup.js); the last test.
    if (group === "sale") continue;
    m.screenLoaders[group] = () => {
      watch.asked.push(group);
      if (watch.stall === group) return new Promise(() => {});
      return watch.refuse === group ? Promise.reject(new TypeError("Failed to fetch dynamically imported module")) : load();
    };
  }
  watch.stop = (originals) => Object.assign(m.screenLoaders, originals);
  return watch;
}

async function opened(role, start) {
  const { m, shopId } = await freshShop();
  const originals = { ...m.screenLoaders };
  const watch = watchFiles(m);
  if (start) m.setStartRoute(start);
  const app = await openAs(m, shopId, role);
  return { m, app, watch, close: () => { watch.stop(originals); app.unmount(); app.restoreConsole(); } };
}

// First, while the file is not here yet: the module keeps it for every later test.
test("what comes after Sell is asked for once, right after the first screen, so no tap waits for it", async () => {
  const { m, shopId } = await freshShop();
  const load = m.screenLoaders.sale;
  let asked = 0;
  m.screenLoaders.sale = () => { asked += 1; return load(); };
  const app = await openAs(m, shopId, "salesperson");
  try {
    assert.equal(asked, 1, "asked for with nothing tapped");
    await app.toSell();
    await app.goHome();
    assert.equal(asked, 1, "not again");
  } finally {
    m.screenLoaders.sale = load;
    app.unmount();
    app.restoreConsole();
  }
});

test("the start asks for no other lazy file, and neither does a person who may not open the screen", async () => {
  const { app, watch, close } = await opened("salesperson");
  try {
    assert.deepEqual(watch.asked, [], "nothing ahead of time");
    for (const route of ["WhatSells", "MoreDetails", "ItemDeliveries", "MyMoney", "StaffAndDevices", "BackupRestore", "MyPlan", "AddShop", "NewItem", "CountStock", "SpentMoney", "YouOweSuppliers"]) {
      await goTo(app, route, { itemId: "x" });
      app.expectAtStart(`${route} is not opened`);
    }
    assert.deepEqual(watch.asked, []);
  } finally { close(); }
});

// rules_global.setup_checklist: the card on Home is a file of its own, asked for by an owner with something left to set up.
test("the setup card's file: never asked for on a salesperson's Home, asked for once on the owner's", async () => {
  for (const [role, asked] of [["salesperson", []], ["owner", ["setupCard"]]]) {
    const { app, watch, close } = await opened(role);
    try {
      assert.deepEqual(watch.asked, [], `${role}: not at the start`);
      await app.goHome();
      assert.deepEqual(watch.asked, asked, `${role}: Home`);
      assert.equal(/Set up your shop/.test(app.text()), role === "owner");
      await app.toSell();
      await app.goHome();
      assert.deepEqual(watch.asked, asked, `${role}: not again`);
    } finally { close(); }
  }
});

test("a start on a screen the person may not open: the check comes before its file is asked for", async () => {
  const { app, watch, close } = await opened("salesperson", { route: "WhatSells", params: {} });
  try {
    app.expectAtStart();
    assert.deepEqual(watch.asked, []);
  } finally { close(); }
});

test("a file that does not arrive is asked for twice, then the amber line and Try again, as often as needed; the sale is kept", async () => {
  const { app, watch, close } = await opened("owner");
  try {
    await app.sellByAmount();
    await app.keys("12");
    watch.refuse = "analysis";
    await goTo(app, "WhatSells");
    assert.match(app.text(), NOT_REACHED);
    assert.ok(has(app, "Go back") && has(app, "Try again"));
    await app.tap("Try again");
    await app.tap("Try again");
    assert.match(app.text(), NOT_REACHED, "still offered while it fails");
    assert.deepEqual(watch.asked, Array(6).fill("analysis"), "each try asks, and once more by itself");
    watch.refuse = null;
    await app.tap("Try again");
    assert.match(app.text(), /What sells/);
    assert.doesNotMatch(app.text(), NOT_REACHED);
    await app.phoneBack();
    assert.equal(app.route, "Sell");
    assert.match(app.text(), /12\.00/, "the amount typed before");
  } finally { close(); }
});

test("a file that never answers ends in the amber line after the time limit; Try again brings the screen", async () => {
  const { app, watch, close } = await opened("owner");
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) => realTimeout(run, ms === 15_000 ? 50 : ms, ...rest);
  try {
    watch.stall = "money";
    await goTo(app, "MyMoney");
    assert.match(app.text(), NOT_REACHED);
    watch.stall = null;
    await app.tap("Try again");
    assert.doesNotMatch(app.text(), NOT_REACHED);
    assert.match(app.text(), /My money/);
  } finally {
    globalThis.setTimeout = realTimeout;
    close();
  }
});

test("a file already here is not asked for again", async () => {
  const { app, watch, close } = await opened("owner");
  try {
    await goTo(app, "CustomersAndSellers");
    assert.match(app.text(), /Customers and sellers/);
    assert.deepEqual(watch.asked, []);
  } finally { close(); }
});

test("one list of lazy files: PosApp imports none of their screens, and names no import() of its own", () => {
  const read = (file) => readFileSync(new URL(`../src/pos/${file}`, import.meta.url), "utf8");
  const app = read("PosApp.jsx");
  const groups = [...read("lazyScreens.jsx").matchAll(/import\("\.\/(\w+\.jsx?)"\)/g)].map(([, file]) => file);
  assert.ok(groups.length > 0);
  for (const file of groups) {
    const screens = file.endsWith(".js") ? [...read(file).matchAll(/from "\.\/([\w/]+)\.jsx"/g)].map(([, name]) => name) : [file.replace(".jsx", "")];
    assert.ok(screens.length > 0, file);
    for (const name of screens) assert.doesNotMatch(app, new RegExp(`from "\\./${name}\\.jsx"`), `${name} comes with the first load`);
  }
  assert.doesNotMatch(app, /\bimport\(|\blazy\(/);
});
