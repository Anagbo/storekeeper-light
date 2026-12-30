import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db, shopDatabaseName } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { closeShop, deleteShop, openShop, withShopDatabase } from "../src/db/shops.js";
import { login, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { CAPABILITIES } from "../src/sync/capabilities.js";
import { toWire } from "../src/sync/wire.js";
import { itemSeal } from "../src/upload/itemFields.js";
import { forgetOldValuesAfterSignIn, loadOldValues, OLD_VALUES_KEY } from "../src/upload/oldValues.js";
import { buildBackup } from "../src/utils/backup.js";
import { freshUploadShop, itemNamed, openAnotherShop, uploadItems, uploadStock, without } from "./helpers/uploadShop.js";

// Upload run 2, ITEM 3: what the undo (run 5) needs, only on this phone.

let shopId;
beforeEach(async () => { shopId = await freshUploadShop(); });
after(() => closeShop());

const addItem = (name, cost = 437) => createProduct({
  name, pricePesewas: 513, costPricePesewas: cost, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000, countedQuantityMilli: 10_000 }
});
const keptIn = (id) => withShopDatabase(id, async (database) => (await database.settings.get(OLD_VALUES_KEY))?.value);

test("price, cost, warning and counting of before, and the ids of everything that was made", async () => {
  const milo = await addItem("Milo");
  const items = await uploadItems(["Milo,6,4.50,,,3", "Bread,5,4,7,,", "Gari,3,,,,"]);
  const stock = await uploadStock(["Milo,5,4.80,", "Bread,2,,"]);
  const [bread, gari] = [await itemNamed("Bread"), await itemNamed("Gari")];
  const events = (uploadId) => db.stockEvents.filter((event) => event.uploadId === uploadId).toArray();
  const ids = async ({ uploadId }) => (await events(uploadId)).map(({ id }) => id).sort();
  const kept = (await loadOldValues()).map((upload) => ({ ...upload, stockEventIds: [...upload.stockEventIds].sort() }));
  assert.deepEqual(kept, [
    {
      uploadId: items.uploadId, kind: "items", savedAt: items.savedAt, deliveryId: null,
      before: [{
        productId: milo.id, pricePesewas: 513, costPesewas: 437, lowStockAtMilli: 2000, trackStock: true, uploadId: null, uploadFingerprint: null,
        set: { pricePesewas: 600, costPesewas: 450, lowStockAtMilli: 3000 }
      }],
      createdItemIds: [bread.id, gari.id], createdSeals: [bread, gari].map(itemSeal), stockEventIds: await ids(items)
    },
    {
      uploadId: stock.uploadId, kind: "stock", savedAt: stock.savedAt, deliveryId: stock.deliveryId,
      before: [{
        productId: milo.id, pricePesewas: 600, costPesewas: 450, lowStockAtMilli: 3000, trackStock: true, uploadId: items.uploadId, uploadFingerprint: bread.uploadFingerprint,
        set: { costPesewas: 480 }
      }],
      createdItemIds: [], createdSeals: [], stockEventIds: await ids(stock)
    }
  ]);
  assert.deepEqual([kept[0].stockEventIds.length, kept[1].stockEventIds.length], [1, 2]);
});

test("the last 5 of each shop", async () => {
  const saved = [];
  for (let index = 1; index <= 7; index += 1) saved.push((await uploadItems([`Item number ${index},5,,,,`])).uploadId);
  assert.deepEqual((await loadOldValues()).map(({ uploadId }) => uploadId), saved.slice(-5));
  await openAnotherShop("Market");
  assert.deepEqual(await loadOldValues(), []);
  await uploadItems(["Bread,5,,,,"]);
  assert.equal((await keptIn(shopId)).length, 5);
});

test("no old cost or price is in anything that is sent, or in a backup file", async () => {
  // Counted, but without an opening count: that event keeps its cost, and belongs in both.
  await createProduct({ name: "Milo", pricePesewas: 513, costPricePesewas: 437, stock: { trackStock: true, unit: "piece" } });
  await db.outbox.clear();
  await uploadItems(["Milo,6,4.50,,,"]);
  await uploadStock(["Milo,5,4.80,7"]);
  const oldAmounts = /:(?:437|513|450|600)[,}]/;
  assert.match(JSON.stringify(await loadOldValues()), oldAmounts);
  const sent = [];
  for (const { table, recordId, fields } of await db.outbox.toArray()) sent.push(...toWire(table, await db.table(table).get(recordId), fields));
  assert.match(JSON.stringify(sent), /:480[,}]/, "the new cost is sent");
  assert.doesNotMatch(JSON.stringify(sent), oldAmounts);
  const backup = JSON.stringify(await buildBackup());
  assert.match(backup, /:480[,}]/);
  assert.doesNotMatch(backup, oldAmounts);
  assert.doesNotMatch(backup, new RegExp(`${OLD_VALUES_KEY}|saveAttempt`));
});

test("without set_costs they are not given out and no old cost is kept", async () => {
  await addItem("Milo");
  await uploadItems(["Milo,6,,,,"]);
  await without(shopId, "set_costs");
  assert.deepEqual(await loadOldValues(), []);
  await uploadItems(["Milo,7,4.90,,,"]);
  await without(shopId);
  assert.deepEqual((await loadOldValues()).map(({ before }) => before[0].costPesewas), [437, null]);
  assert.deepEqual((await loadOldValues()).map(({ before }) => before[0].set), [{ pricePesewas: 600 }, { pricePesewas: 700 }]);
});

async function signIn(reply) {
  await setApiUrl("https://api.example.test");
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({
      accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", ...reply
    })
  }));
  await login({ phone: "0244123456", pin: "482913" });
  await forgetOldValuesAfterSignIn();
}

test("a person without set_costs signs in: gone from every shop on the phone, the open one and the others", async () => {
  await uploadItems(["Bread,5,,,,"]);
  const other = await openAnotherShop("Market");
  await uploadItems(["Bread,5,,,,"]);
  const everyRight = [...CAPABILITIES];
  // Their shop is not on this phone yet, so the open one is still nobody's: only the session says what they may do.
  await signIn({ role: "owner", shopIds: ["shop-elsewhere"], capabilities: everyRight });
  assert.deepEqual([(await keptIn(shopId)).length, (await keptIn(other)).length], [1, 1], "an owner keeps them");
  await signIn({ role: "salesperson", shopIds: ["shop-elsewhere"], capabilities: ["sell", "receive_stock"] });
  assert.deepEqual([await keptIn(shopId), await keptIn(other)], [undefined, undefined]);
  assert.equal((await itemNamed("Bread")).name, "Bread", "nothing else is touched");
});

test("an older server without a list of rights: the role decides", async () => {
  await uploadItems(["Bread,5,,,,"]);
  await signIn({ role: "owner", shopIds: ["shop-elsewhere"] });
  assert.equal((await keptIn(shopId)).length, 1);
  await signIn({ role: "salesperson", shopIds: ["shop-elsewhere"] });
  assert.equal(await keptIn(shopId), undefined);
});

test("every sign-in screen goes through it", () => {
  const code = readFileSync("src/pos/SignInScreens.jsx", "utf8");
  assert.equal(code.match(/await openShopAfterSignIn\(/g).length, 3);
  assert.equal(code.match(/\bafterSignIn\(/g).length, 1, "only inside openShopAfterSignIn");
  // The owner who may only look opens one shop first (viewerShops.js); before either way the old costs are gone.
  assert.equal(code.match(/\bopenFirstShop\(/g).length, 1, "only inside openShopAfterSignIn");
  assert.match(code, /await forgetOldValuesAfterSignIn\(\);\s+(?:\/\/.*\s+)?if \(isViewerSession\(\)\) return .*openFirstShop\(reply, options\);\s+return afterSignIn\(/);
});

test("they go with the shop when it leaves the phone", async () => {
  await uploadItems(["Bread,5,,,,"]);
  const other = await openAnotherShop("Market");
  await deleteShop(shopId);
  assert.equal((await Dexie.getDatabaseNames()).includes(shopDatabaseName(shopId)), false);
  await openShop(other);
});
