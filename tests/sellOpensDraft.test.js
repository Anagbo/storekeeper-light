import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery } from "./helpers/renderJsx.js";

// The sale in progress when Sell opens again in the other mode than it was left in (rules_global.sell_items_first 7: no
// line is ever dropped). Where it opens is measured in sellOpensEdge.test.js.
after(async () => { db.close(); await db.delete(); });

beforeEach(async () => {
  resetBrowserBack();
  await setPreference("posSetupCompleted", true);
  await db.products.clear();
  const item = await createProduct({ name: "Rice", pricePesewas: 400 });
  setLiveQuery((deps, query) => String(query).includes("db.products.toArray") ? { products: [item] } : String(query).includes("bestSellerSince") ? new Map() : undefined);
});

async function open(t, width) {
  const app = await openPosApp({ width });
  t.after(() => { app.restoreConsole(); setLiveQuery(() => undefined); });
  return app;
}

// The cart as 20 draws it (getCart in SellItemsParts.jsx): an amount with no lines yet is the Other amount line.
const lines = (app) => {
  const { saleItems = [], amountPesewas } = app.params;
  if (!saleItems.length && amountPesewas > 0) return [`Other amount ${amountPesewas}`];
  return saleItems.map((line) => `${line.name} ${line.unitPricePesewas}`);
};

async function addRice(app) {
  await app.tap(/^R?Rice/);
  if (app.route === "HowManyItem") await app.tap("Add 1");
}

test("wide: an amount typed on the keypad is the Other amount line when the sidebar opens Sell on Items again", async (t) => {
  const app = await open(t, 1280);
  assert.equal(app.route, "SellWithItems");
  await app.tap("Sell by amount");
  await app.keys(["7"]);
  await app.side("MyItems");
  await app.side("Sell");
  assert.equal(app.route, "SellWithItems", "Items, as from every page");
  assert.deepEqual(lines(app), ["Other amount 700"]);
  // With an item kept too, and the amount changed on the keypad after it: both lines, the amount as it is now.
  await addRice(app);
  await app.tap("Sell by amount");
  await app.keys(["5"]);
  await app.side("PeopleWhoOweYou");
  await app.side("Sell");
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(lines(app), ["Other amount 7500", "Rice 400"]);
  // Left on Items: the cart is as it was left.
  await app.side("MyItems");
  await app.side("Sell");
  assert.deepEqual(lines(app), ["Other amount 7500", "Rice 400"]);
  await app.phoneBack();
  assert.equal(app.route, "MyItems", "Back is the page Sell was opened on");
});
