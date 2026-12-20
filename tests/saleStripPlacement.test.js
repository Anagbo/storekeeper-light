import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { setPreference } from "../src/db/preferences.js";
import { createProduct } from "../src/db/products.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.sale_strip_placement, the real PosApp on the phone, both placements: the same words and actions,
// Undo and its seconds at 17px or larger, and the Next bar gone only with the bottom placement while the strip shows.
const RECEIPTS = { VITE_ENABLE_POS_RECEIPTS: "true" };

after(async () => {
  db.close();
  await db.delete();
});

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

let current = null;
const close = () => {
  current?.unmount();
  current?.restoreConsole();
  current = null;
};
beforeEach(async () => {
  close();
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.transactions, db.payments, db.settings, db.saveAttempts, db.products].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

const nodes = (app) => [...walk(app.view.tree)].filter((node) => node.props);
const find = (app, attribute) => nodes(app).find((node) => node.props[attribute] !== undefined) ?? null;
const strip = (app) => find(app, "data-sale-strip");
const inStrip = (app, attribute) => [...walk(strip(app))].find((node) => node.props?.[attribute] !== undefined) ?? null;
const nextBar = (app) => /Next · /.test(app.text());

async function open(placement, options = {}) {
  close();
  current = await openPosApp({ env: { ...RECEIPTS, VITE_SALE_STRIP: placement }, ...options });
  return current;
}
async function cashSale(app) {
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Done");
}

// One test per placement: each env loads its own bundle of the app, with its own sale-draft store.
for (const [setting, placement] of [["bottom", "bottom"], ["top", "top"], ["middle", "bottom"]]) {
  test(`VITE_SALE_STRIP=${setting}: the ${placement} strip, its words, actions and 17px seconds, and the Next bar`, async () => {
    const app = await open(setting);
    await cashSale(app);
    assert.equal(strip(app).props["data-sale-strip"], placement);
    assert.equal(Boolean(find(app, "data-sale-strip-top")), placement === "top", "only the top one is under the header");
    assert.match(textOf(strip(app)).replace(/\s+/g, " ").trim(), /^Sale recorded · ₵8\.00/);
    const buttons = [...walk(strip(app))].filter((node) => node.type === "button");
    assert.deepEqual(buttons.map((node) => textOf(node).trim().replace(/\d+s$/, "")), ["Send receipt", "Undo", "Details"]);
    for (const button of buttons) assert.match(button.props.className, /(^| )h-12( |$)/, "48px high");
    const undo = inStrip(app, "data-sale-undo");
    const seconds = inStrip(app, "data-sale-undo-seconds");
    assert.match(textOf(seconds), /^\d+s$/, "the seconds are counting");
    for (const node of [undo, seconds]) {
      assert.match(node.props.className, /(^| )text-\[17px\]( |$)/, "17px");
      assert.doesNotMatch(node.props.className, /text-(xs|sm|base|\[1[0-6]px\])/, "nothing smaller");
    }
    assert.equal(nextBar(app), placement === "top", "the Next bar is hidden only by the bottom strip");
    await app.tap("5");
    assert.equal(strip(app), null, "typing an amount ends it");
    assert.match(app.text(), /Next · ₵5\.00/, "the Next bar is there as before");
  });

  test(`VITE_SALE_STRIP=${setting}: on Sell with items the strip goes when an item is added, and the Next bar stays or returns`, async () => {
    await createProduct({ name: "Bread", pricePesewas: 500 });
    const app = await open(setting);
    await app.toSell();
    const tile = async () => {
      for (let round = 0; round < 50 && !find(app, "data-item-tile"); round += 1) await app.settle();
    };
    await tile();
    await app.tap(/^Bread, /);
    await app.tap(/^Add \d/);
    await app.tap(/^Next · /);
    await app.tap("Cash");
    await app.tap(/^Done$/);
    assert.equal(strip(app).props["data-sale-strip"], placement);
    assert.equal(nextBar(app), placement === "top");
    await tile();
    await app.tap(/^Bread, /);
    await app.tap(/^Add \d/);
    assert.equal(strip(app), null);
    assert.match(app.text(), /Next · ₵5\.00/);
  });

  test(`VITE_SALE_STRIP=${setting}: wide keeps 30 and has no strip`, async () => {
    const app = await open(setting, { width: 800 });
    await cashSale(app);
    assert.equal(app.route, "SaleRecorded");
    assert.equal(strip(app), null);
  });
}
