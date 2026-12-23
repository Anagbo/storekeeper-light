import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// The screens that are not in the first load (src/pos/lazyScreens.jsx): a person who may not open one never asks for
// its file; one that does not arrive says so, with Try again, and the sale in progress stays; then it opens.
// The files are kept once loaded, so the tests that count what is asked for come first.

// Every file asked for, by group; `refuse` makes the files of one group fail.
function watchFiles(m) {
  const watch = { asked: [], refuse: null };
  for (const [group, load] of Object.entries(m.screenLoaders)) {
    m.screenLoaders[group] = () => {
      watch.asked.push(group);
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

test("the start asks for no lazy file, and neither does a person who may not open the screen", async () => {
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

test("a file that does not arrive: the existing words and Try again, as often as needed; the sale is kept", async () => {
  const { app, watch, close } = await opened("owner");
  try {
    await app.sellByAmount();
    await app.keys("12");
    watch.refuse = "analysis";
    await goTo(app, "WhatSells");
    assert.match(app.text(), /Could not load this\. Try again\./);
    assert.ok(has(app, "Go back") && has(app, "Try again"));
    await app.tap("Try again");
    await app.tap("Try again");
    assert.match(app.text(), /Could not load this\. Try again\./, "still offered while it fails");
    assert.deepEqual(watch.asked, ["analysis", "analysis", "analysis"], "each try asks again");
    watch.refuse = null;
    await app.tap("Try again");
    assert.match(app.text(), /What sells/);
    assert.doesNotMatch(app.text(), /Could not load this/);
    await app.phoneBack();
    assert.equal(app.route, "Sell");
    assert.match(app.text(), /12\.00/, "the amount typed before");
  } finally { close(); }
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
    const screens = file.endsWith(".js") ? [...read(file).matchAll(/from "\.\/(\w+)\.jsx"/g)].map(([, name]) => name) : [file.replace(".jsx", "")];
    assert.ok(screens.length > 0, file);
    for (const name of screens) assert.doesNotMatch(app, new RegExp(`from "\\./${name}\\.jsx"`), `${name} comes with the first load`);
  }
  assert.doesNotMatch(app, /\bimport\(|\blazy\(/);
});
