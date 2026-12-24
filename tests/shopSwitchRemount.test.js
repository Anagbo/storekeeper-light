import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { test } from "node:test";
import { flushEffects, loadJsx, render, textOf } from "./helpers/renderJsx.js";

// Data model 1G-1: switching shop remounts the whole app tree (App.jsx keys it by the switch), so the
// screen shows the other shop and nothing of the old one stays.

function installWindow() {
  const listeners = {};
  globalThis.window = {
    history: { state: null, pushState() {}, replaceState() {}, back() {} },
    location: { href: "http://localhost/" },
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    removeEventListener() {},
    setInterval() { return 0; },
    clearInterval() {},
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; }
  };
  // documentElement: the app paints the shop's palette on it.
  globalThis.document ??= { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {}, removeProperty() {} } } };
}

async function settle(view, rounds = 30) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  view.rerender();
}

// The instance that carries the root key (the lazy PosApp wrapper in App.jsx): "…#shop-<generation>".
const posAppKeys = (view) => [...view.instances.keys()].filter((key) => /#shop-\d+$/.test(key));

test("switching shop remounts the app tree and shows the other shop's name; the first start opens one shop", async () => {
  installWindow();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  const consoleError = console.error;
  console.error = () => {};
  try {
    const app = await loadJsx("tests/helpers/appShopsEntry.js");
    const view = render({ type: app.App, props: {} }, { unmount: true });
    await settle(view);
    const [first] = await app.listShops();
    assert.equal(app.currentShopId(), first.id, "App opened the default shop before the first screen");
    assert.match(textOf(view.tree), /My shop/, "no name saved: My shop, as before");
    await app.saveShopName("Ama Stores");
    await settle(view);
    assert.match(textOf(view.tree), /Ama Stores/);
    const before = posAppKeys(view);
    assert.equal(before.length, 1);
    const kofi = await app.createShop("Kofi Shop");

    await app.openShop(kofi.id);
    await settle(view);
    const after = posAppKeys(view);
    assert.equal(after.length, 1);
    assert.notEqual(after[0], before[0], "a new PosApp instance (remounted)");
    assert.equal(view.instances.has(before[0]), false, "the old shop's tree is gone");
    assert.match(textOf(view.tree), /Kofi Shop/);
    assert.doesNotMatch(textOf(view.tree), /Ama Stores/, "nothing of the old shop stays on screen");

    await app.openShop(first.id);
    await settle(view);
    assert.match(textOf(view.tree), /Ama Stores/);
    assert.doesNotMatch(textOf(view.tree), /Kofi Shop/);
  } finally {
    console.error = consoleError;
  }
});
