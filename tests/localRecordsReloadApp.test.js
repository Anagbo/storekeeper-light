import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { test } from "node:test";
import { findButton, flushEffects, loadJsx, render, textOf } from "./helpers/renderJsx.js";

// Wiring 90 reload rule, through App.jsx: a start with an unanswered question shows screen 90 and no
// app behind it; the answer opens the server shop and the app starts on it.

function installWindow() {
  globalThis.window = {
    history: { state: null, pushState() {}, replaceState() {}, back() {} },
    location: { href: "http://localhost/" },
    addEventListener() {},
    removeEventListener() {},
    setInterval() { return 0; },
    clearInterval() {},
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; }
  };
  // documentElement: the app paints the shop's palette on it.
  globalThis.document ??= { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {}, removeProperty() {} } } };
}

async function until(view, check, what) {
  const end = Date.now() + 10_000;
  for (;;) {
    view.rerender();
    flushEffects(view, { tracked: true });
    view.rerender();
    if (check()) return;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}: ${textOf(view.tree).slice(0, 200)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a start with a pending question shows it before any shop opens; Leave on this phone only starts the app on the server shop", async () => {
  installWindow();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  const consoleError = console.error;
  console.error = () => {};
  try {
    const app = await loadJsx("tests/helpers/appShopsEntry.js");
    const local = await app.createShop("Kejetia", { now: 1 });
    const server = await app.createShop("Adum Stores", { now: 2 });
    await app.openShop(local.id);
    await app.createProduct({ name: "Milo", sellingPricePesewas: 500 });
    await app.closeShop();
    await app.appDb.shops.update(local.id, { pendingChoice: true });
    await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [server.id] });

    const view = render({ type: app.App, props: {} }, { unmount: true });
    await until(view, () => /This phone has records from before/.test(textOf(view.tree)), "the question");
    assert.match(textOf(view.tree), /1 item is on this phone and is not in your shop yet\./);
    assert.doesNotMatch(textOf(view.tree), /Kejetia|Adum Stores/, "no app screen behind it");
    assert.equal(app.currentShopId(), null);

    findButton(view.tree, "Leave on this phone only").props.onClick();
    await until(view, () => /Adum Stores/.test(textOf(view.tree)), "the app on the server shop");
    assert.equal(app.currentShopId(), server.id);
    assert.equal((await app.appDb.shops.get(local.id)).pendingChoice, undefined);
  } finally {
    console.error = consoleError;
  }
});
