import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { itemPricePesewas } from "../src/lib/itemPrice.js";
import { thingToWire } from "../src/sync/wire.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { useTestShop } from "./helpers/backupShop.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// A3 item 2 (backlog L76): "not priced yet" is null, not 0. New writes save null; old data with 0 keeps
// working, and both behave the same on Sell (the owner types the price on 37; nothing sells at ₵0).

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

const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures", "stockEvents", "saveAttempts"];

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await useTestShop();
  await Promise.all(TABLES.filter((name) => db.tables.some((table) => table.name === name)).map((name) => db.table(name).clear()));
});

test("itemPricePesewas reads null, 0 and missing as not priced yet; a real price as itself", () => {
  assert.equal(itemPricePesewas({ defaultPricePesewas: null }), null);
  assert.equal(itemPricePesewas({ defaultPricePesewas: 0 }), null, "older data");
  assert.equal(itemPricePesewas({}), null);
  assert.equal(itemPricePesewas(undefined), null);
  assert.equal(itemPricePesewas({ defaultPricePesewas: 250 }), 250);
});

for (const [label, price] of [["a new item with no price (null)", null], ["an old item priced 0", 0]]) {
  test(`Sell: ${label} says Set price and asks for the price on 37, never adds ₵0`, async () => {
    await setPreference("posSetupCompleted", true);
    await db.products.add(product({ name: "Sugar", defaultPricePesewas: price }));
    const app = await openPosApp();
    after(() => app.restoreConsole());
    await app.sellByAmount();
    await app.tap(/^(Sell with items|Items, \d+ added)$/);
    assert.equal(app.route, "SellWithItems");
    const tile = [...walk(app.view.tree)].find((node) => node.type === "button" && /Sugar/.test(textOf(node)));
    assert.ok(tile, "the Sugar tile");
    assert.match(textOf(tile), /Set price/);
    await app.tap(/^S?Sugar/);
    assert.equal(app.route, "HowMuchIsItem");
    assert.deepEqual(app.params.saleItems ?? [], [], "nothing was added at ₵0");
    await app.keys(["3"]);
    await app.tap(/Save price/);
    assert.equal(app.route, "SellWithItems");
    assert.deepEqual((app.params.saleItems ?? []).map((line) => [line.name, line.unitPricePesewas]), [["Sugar", 300]]);
  });
}

test("backup and restore keep a null price null (and an old 0 stays 0)", async () => {
  const fresh = await createProduct({ name: "Water" });
  await db.products.add(product({ name: "Milo", defaultPricePesewas: 0 }));
  const backup = await buildBackup();
  assert.equal(backup.data.products.find((item) => item.id === fresh.id).defaultPricePesewas, null);
  await Promise.all(TABLES.filter((name) => db.tables.some((table) => table.name === name)).map((name) => db.table(name).clear()));
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  const restored = await db.products.toArray();
  assert.equal(restored.find((item) => item.name === "Water").defaultPricePesewas, null);
  assert.equal(restored.find((item) => item.name === "Milo").defaultPricePesewas, 0);
});

test("the sync payload sends a null price as null (the server takes null money)", async () => {
  const water = await createProduct({ name: "Water" });
  const changes = Object.assign({}, ...thingToWire("products", water).map((change) => change.changes));
  assert.equal("defaultPricePesewas" in changes, true);
  assert.equal(changes.defaultPricePesewas, null);
});
