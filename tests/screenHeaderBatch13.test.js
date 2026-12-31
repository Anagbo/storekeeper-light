import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NOT_CONVERTED } from "./screenHeaderAllowList.js";
import { loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => []);

// rules_global.screen_hierarchy, roll-out batch 13: the wide-only parts (Items, the item editor pane, Owed, Sell with
// items, the Settings pane, Today’s transactions) draw the shared parts only, and the allow-list is empty. Position and
// size are checked in Edge (screenHeaderBatch13Edge).
const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

test("the allow-list is empty", () => {
  assert.deepEqual(NOT_CONVERTED, []);
});

test("the Settings pane title is the shared card title (h2, same id)", async () => {
  const module = await loadJsx("src/pos/SettingsPane.jsx");
  const tree = render({ type: module.SettingsPane, props: { id: "shop", title: "Shop", children: null } }).tree;
  const title = [...walk(tree)].find((node) => node.props?.["data-card-title"] !== undefined);
  assert.ok(title, "a card title");
  assert.equal(title.props.id, "settings-pane-shop");
});

test("the source: the wide parts draw no own Back, heading or title text", () => {
  for (const file of ["pos/SellWithItemsWide.jsx", "pos/SettingsPane.jsx"]) {
    const source = code(file);
    assert.doesNotMatch(source, /<PosBackButton\b/, `${file}: no own Back button`);
    assert.doesNotMatch(source, /<h[1-3]\b/, `${file}: no own heading`);
    assert.doesNotMatch(source, /\bfont-title\b/, `${file}: no own title text`);
  }
  // wide_v2 E (23 Dec 2026): 20 and 39 are titled as their row in the sidebar, Sell and Items.
  assert.match(code("pos/SellWithItemsWide.jsx"), /<ScreenHeader wide title=\{t\("sell\.title"\)\} onBack=\{onBack\}/);
  // wide_v2 H: every wide page hands its Back over; the shell's one rule says whether it shows (wideBackRule.test.js).
  assert.match(code("pos/ItemScreens.jsx"), /<ScreenHeader wide title=\{t\("items\.title"\)\} onBack=\{onBack\} \/>/);
  assert.match(code("pos/ItemScreens.jsx"), /<ItemsWide [^>]*onBack=\{onBack\}/);
  assert.match(code("pos/ItemScreens.jsx"), /<CardTitle as="h2" id="item-pane-title"/);
  assert.match(code("pos/OwedScreens.jsx"), /<ScreenHeader wide title=\{posText\("nav\.owed"\)\} onBack=\{onBack\} \/>/);
  assert.match(code("pos/TodaysTransactions.jsx"), /<ScreenHeader wide title=\{t\("transactions\.title"\)\} onBack=\{onBack\} \/>/);
});
