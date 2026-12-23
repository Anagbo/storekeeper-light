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

test("Just numbers: the keypad opens with the items of the sale in progress; none is dropped, and an emptied cart stays empty", async (t) => {
  await setPreference("sellMode", "numbers");
  t.after(() => setPreference("sellMode", "items"));
  for (const width of [360, 1280]) {
    resetBrowserBack();
    const app = await open(t, width);
    assert.equal(app.route, "Sell", `${width}: opens on the keypad`);
    await app.keys(["7"]);
    await app.tap("Sell with items");
    await addRice(app);
    await app.tab("Items");
    await app.tab("Sell");
    assert.equal(app.route, "Sell", `${width}: the keypad again`);
    // Rice 4.00 and the typed 7.00.
    await app.tap(/^Next · (?<!GH)₵11\.00$/);
    assert.deepEqual(lines(app), ["Other amount 700", "Rice 400"], `${width}: every line goes on to the payment`);
    await app.phoneBack();
    await app.tap(/^(Sell with items|Items, \d+ added)$/);
    // The cart emptied on Items: nothing comes back on the keypad.
    if (width < 768) await app.tap("Show this sale");
    await app.tap("Remove Rice");
    await app.tab("Items");
    await app.tab("Sell");
    assert.equal(app.route, "Sell");
    assert.equal(app.saleDraft.keptDrafts?.SellWithItems, undefined, `${width}: no kept items`);
    await app.tap(/^Next · (?<!GH)₵7\.00$/);
    app.unmount();
  }
});

test("phone: an amount typed on the keypad is the Other amount line when Sell opens on Items again, by a tab or by Back", async (t) => {
  const app = await open(t, 360);
  await app.tap("Sell by amount");
  await app.keys(["7"]);
  await app.tab("Items");
  await app.tab("Sell");
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(lines(app), ["Other amount 700"]);
  // Left on Items and opened again: as it was left, not added a second time.
  await addRice(app);
  await app.tab("Items");
  await app.tab("Sell");
  assert.deepEqual(lines(app), ["Other amount 700", "Rice 400"]);
  // Changed on the keypad with an item kept: the amount as it is now. The phone's Back from a tab opens Sell too.
  await app.tap("Sell by amount");
  await app.keys(["5"]);
  await app.tab("Items");
  await app.phoneBack();
  assert.equal(app.route, "SellWithItems");
  assert.deepEqual(lines(app), ["Other amount 7500", "Rice 400"]);
  // Cleared on the keypad: gone from the sale, the item stays.
  await app.tap("Sell by amount");
  await app.keys(["Delete last digit", "Delete last digit"]);
  await app.tab("Items");
  await app.tab("Sell");
  assert.deepEqual(lines(app), ["Rice 400"]);
  // Taken out on Items: it does not come back on Items.
  await app.tap("Show this sale");
  await app.tap("Remove Rice");
  await app.tab("Items");
  await app.tab("Sell");
  assert.deepEqual(lines(app), []);
});

test("Other amount taken out on Items is gone from the keypad too, on the phone and on wide; a new amount counts", async (t) => {
  for (const width of [360, 1280]) {
    resetBrowserBack();
    const app = await open(t, width);
    await app.tap("Sell by amount");
    await app.keys(["7"]);
    await app.tap("Sell with items");
    await addRice(app);
    if (width < 768) await app.tap("Show this sale");
    await app.tap("Remove Other amount");
    assert.deepEqual(lines(app), ["Rice 400"], `${width}: the item stays`);
    await app.tap("Sell by amount");
    assert.equal(app.params.amountText, "", `${width}: an empty keypad`);
    await app.tap(/^Next · (?<!GH)₵4\.00$/);
    await app.phoneBack();
    // The keypad is not locked: what is typed now is the amount.
    await app.keys(["3"]);
    await app.tap(/^Items, 1 added$/);
    assert.deepEqual(lines(app), ["Other amount 300", "Rice 400"], `${width}: the new amount, once`);
    // The amount alone, taken out: no sale in progress is left.
    if (width < 768) await app.tap("Show this sale");
    await app.tap("Remove Rice");
    await app.tap("Remove Other amount");
    assert.deepEqual(lines(app), []);
    assert.equal(app.saleDraft.Sell?.amountPesewas ?? 0, 0, `${width}: nothing held on the keypad`);
    app.unmount();
  }
});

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
