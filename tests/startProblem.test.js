import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { test } from "node:test";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// 1G-2 step 0: when the shop cannot be opened at start, a plain screen (heading, one line, Try again)
// instead of a blank page. Try again runs the open again; the error is logged.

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

async function settle(view, rounds = 30) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  view.rerender();
}

const classesOf = (node) => new Set(String(node?.props?.className ?? "").split(/\s+/).filter(Boolean));

test("a shop that cannot be opened shows the start-problem screen; Try again opens it", async () => {
  installWindow();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  const consoleError = console.error;
  const logged = [];
  console.error = (...args) => { logged.push(args); };
  try {
    const app = await loadJsx("tests/helpers/appShopsEntry.js");
    const failure = new Error("Another tab holds the database.");
    app.appDb.shops.orderBy = () => { throw failure; };

    const view = render({ type: app.App, props: {} }, { unmount: true });
    await settle(view);
    const text = textOf(view.tree);
    assert.match(text, /We couldn’t open your shop on this phone\./);
    assert.match(text, /Close other StoreKeeper tabs, then try again\./);
    assert.doesNotMatch(text, /My shop/, "no app screen behind it");
    const buttons = [...walk(view.tree)].filter((node) => node.type === "button");
    assert.equal(buttons.length, 1, "one button");
    const tryAgain = findButton(view.tree, "Try again");
    assert.ok(tryAgain);
    const [hostButton] = buttons;
    assert.match(textOf(hostButton), /Try again/);
    const classes = classesOf(hostButton);
    assert.equal(hostButton.props["data-look"], "main", "the shared primary button");
    assert.ok(classes.has("min-h-14"), "48px or taller");
    assert.ok(logged.some(([message, error]) => /could not be opened/.test(message) && error === failure), "the error is logged");

    delete app.appDb.shops.orderBy;
    tryAgain.props.onClick();
    await settle(view);
    assert.doesNotMatch(textOf(view.tree), /We couldn’t open your shop/);
    assert.match(textOf(view.tree), /My shop/, "the app opened");
    assert.equal((await app.listShops()).length, 1, "one shop, opened by the retry");
    assert.equal(app.currentShopId(), (await app.listShops())[0].id);
  } finally {
    console.error = consoleError;
  }
});
