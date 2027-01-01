import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, csv, openUpload, step, text, uploadFolder } from "./helpers/uploadScreen.js";
import { daysAgo, openUploadStock, shownDay, stockCsv, stockShop } from "./helpers/uploadStock.js";

// Undo this upload (rules_global.upload_undo) on 95 and 96, in a real browser and with real files. The rules one by one are
// in uploadUndo.test.js, the sizes in uploadUndoSizesEdge.test.js, two phones and the server in uploadSaveSync.test.js.

const SEEDS = {
  shop: stockShop(),
  // Another phone of the shop, before its first sync.
  otherPhone: `
    const shopId = await openFreshShop();
    await setPreference("sellMode", "items");
    await becomeRole(shopId, "owner");`,
  twoShops: `
    const shops = await import("./src/db/shops.js");
    const shopId = await openFreshShop();
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    for (const id of [other.id, shopId]) {
      await shops.openShop(id);
      await setPreference("posSetupCompleted", true);
      await setPreference("sellMode", "items");
      await createProduct({ name: "Milo tin", pricePesewas: 2500, costPricePesewas: 1800, unit: "piece", stock: { trackStock: true, unit: "piece", countedQuantityMilli: 12000 } });
    }
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });`
};

const EACH_LOAD = `
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { updateProduct } = await import("./src/db/products.js");
  const { recordStockCount } = await import("./src/db/stock.js");
  const { loadStockNow } = await import("./src/db/stockBatches.js");
  const { getItemProfit } = await import("./src/lib/itemProfit.js");
  const { applyPullPage } = await import("./src/sync/pull.js");
  const { eventToWire, thingToWire } = await import("./src/sync/wire.js");
  const item = async (name) => (await db.products.toArray()).find((one) => one.name === name && !one.deletedAt);
  // The whole shop as its screens read it, one text an item: price, cost, warning, on hand, what each delivery has left at
  // which cost (the value of the shelf), what was sold and earned; and the profit of the shop.
  window.__shop = async () => {
    const { products, items } = await loadStockNow({ withCost: true });
    const all = products.map((one) => {
      const { batches = [], soldMilli, lostMilli, onHandMilli, profitPesewas, lastSaleAt } = items.get(one.id) ?? {};
      const left = batches.map((batch) => [batch.id, batch.leftMilli, batch.unitCostPesewas]);
      return JSON.stringify([one.name, one.defaultPricePesewas, one.cost_price_pesewas, one.lowStockAtMilli, one.onHandMilli, one.uploadFingerprint, left, soldMilli, lostMilli, onHandMilli, profitPesewas, lastSaleAt]);
    });
    return [...all.sort(), getItemProfit(await db.transactions.toArray(), products).profitPesewas];
  };
  // [price, cost, on hand] by name.
  window.__items = async () => Object.fromEntries((await db.products.toArray()).filter((one) => !one.deletedAt).map((one) => [one.name, [one.defaultPricePesewas, one.cost_price_pesewas ?? null, one.trackStock ? one.onHandMilli / 1000 : null]]));
  window.__opposite = async () => (await db.stockEvents.toArray()).filter(({ reversalOf }) => reversalOf).length;
  window.__sell = async (name, count) => {
    const { id, unit, defaultPricePesewas: price } = await item(name);
    await recordCashSale({ amountPesewas: price * count, saleItems: [{ productId: id, name, quantityMilli: count * 1000, unit, unitPricePesewas: price }] });
    return true;
  };
  window.__count = async (name, count) => { await recordStockCount({ productId: (await item(name)).id, countedQuantityMilli: count * 1000 }); return true; };
  window.__price = async (name, pricePesewas) => { await updateProduct((await item(name)).id, { name, pricePesewas }); return true; };
  window.__become = (role) => becomeRole(currentShopDatabase().shopId, role).then(() => true);
  window.__sendAll = async () => {
    const things = (await db.products.toArray()).map((one) => {
      const changes = thingToWire("products", one);
      const thing = { id: one.id, shopId: one.shopId, kind: changes[0].kind, data: {}, fieldClock: {}, updatedAt: one.updatedAt, deletedAt: one.deletedAt ?? null };
      for (const { at, deviceId, changes: fields } of changes) for (const [field, value] of Object.entries(fields)) { thing.data[field] = value; thing.fieldClock[field] = { t: at, d: deviceId }; }
      return thing;
    });
    const events = [...(await db.stockEvents.toArray()).map((event) => eventToWire("stockEvents", event)), ...(await db.transactions.toArray()).map((sale) => eventToWire("transactions", sale))];
    return { things, events, cursor: Date.now(), hasMore: false };
  };
  window.__receive = (page) => applyPullPage(currentShopDatabase(), page);`;

const QUESTION = "[role=alertdialog]";
const CANNOT = "Cannot undo: something was sold, counted or changed since.";
const shop = async (app) => (await app.evaluate("window.__shop()")).join("\n");
const items = (app) => app.evaluate("window.__items()");
const press = (app, selector) => app.evaluate(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
const there = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const undoButton = (app) => waitFor(() => there(app, "[data-upload-undo]:not(:disabled)"), "Undo this upload");
const noQuestion = (app) => waitFor(async () => !(await there(app, QUESTION)), "no question");
const undone = (app) => waitFor(() => there(app, "[data-upload-undone]"), "Upload undone");
const lines = (app) => app.evaluate(`[...document.querySelectorAll("${QUESTION} [data-undo-count]")].map((line) => line.textContent)`);

// The question, with its two lines.
async function ask(app) {
  await undoButton(app);
  await press(app, "[data-upload-undo]");
  await waitFor(() => there(app, `${QUESTION} [data-undo-count]`), "the question");
  assert.equal(await text(app, `${QUESTION} h2`), "Undo this upload?");
  return lines(app);
}
async function undo(app, expected) {
  assert.deepEqual(await ask(app), expected);
  await press(app, `${QUESTION} [data-question-pair] button:last-child`);
  await undone(app);
  await noQuestion(app);
}
async function save(app, path) {
  await chooseFile(app, path);
  await step(app, "check");
  await waitFor(() => there(app, "[data-upload-save]:not(:disabled)"), "Save");
  await press(app, "[data-upload-save]");
  await step(app, "saved");
}
async function uploadItems(app, path) {
  await openUpload(app);
  await save(app, path);
}
async function uploadStock(app, path) {
  await openUploadStock(app);
  await save(app, path);
}
const back = (n) => (n === 1 ? "1 item goes back to how it was." : `${n} items go back to how they were.`);
const stay = (n) => (n === 1 ? "1 item stays as it is: sold, counted or changed since." : `${n} items stay as they are: sold, counted or changed since.`);
const clean = (folder) => rmSync(folder.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
const options = (timeout) => ({ skip: browser ? false : "no browser", timeout });

test("Undo this upload, the whole way with real files", options(600_000), async (t) => {
  const folder = uploadFolder();
  const newItems = folder.file("items.csv", csv([["Tea", "5.00", "4.00", "7", "piece", "2"], ["Eggs", "3.00", "", "30", "", ""], ["Oil", "12.00", "", "", "", ""]]));
  const stock = folder.file("stock.csv", stockCsv([["Milo tin", "24", "18.50", "26.00"], ["Soap", "48", "4.50", ""], ["Soap", "12", "", ""], ["Rice", "10", "3.10", "4.50"]]));
  try {
    await withEdgeApp({ seeds: SEEDS, eachLoad: EACH_LOAD }, async (app) => {
      await t.test("at once, on SAVED: Cancel changes nothing, a double press undoes once, and the shop is exactly as before", async () => {
        await app.open("shop", 412, 915);
        const before = await shop(app);
        await uploadStock(app, stock);
        const saved = await shop(app);
        assert.notEqual(saved, before);
        assert.deepEqual(await ask(app), [back(3)], "the soap in two rows is one item");
        await app.click("^Cancel$");
        await noQuestion(app);
        assert.equal(await shop(app), saved);
        await ask(app);
        await app.evaluate(`(() => { const yes = document.querySelector("${QUESTION} [data-question-pair] button:last-child"); yes.click(); yes.click(); return true; })()`);
        await undone(app);
        assert.equal(await text(app, "[data-upload-saved] h2"), "Upload undone");
        await waitFor(() => app.evaluate(`document.activeElement === document.querySelector("[data-upload-saved] h2")`), "the result has the focus");
        assert.equal(await there(app, "[data-upload-undo]"), false);
        assert.equal(await shop(app), before);
        assert.equal(await app.evaluate("window.__opposite()"), 4);
        await app.click("^Done$");
      });

      await t.test("after Done, from the card: its day, time and number; then the same file again, with no question", async () => {
        await app.open("shop", 412, 915);
        const before = await shop(app);
        await openUpload(app);
        await sleep(300);
        assert.equal(await there(app, "[data-upload-last]"), false, "no upload yet: no card");
        await save(app, newItems);
        await app.click("^Done$");
        await openUploadStock(app);
        await sleep(300);
        assert.equal(await there(app, "[data-upload-last]"), false, "the card of the items is not on Upload stock");
        await openUpload(app);
        await undoButton(app);
        assert.match(await text(app, "[data-upload-last]"), new RegExp(`^Last upload${shownDay(daysAgo(0))}, \\d\\d:\\d\\d · 3 items savedUndo this upload$`));
        await undo(app, [back(3)]);
        assert.equal(await text(app, "[data-upload-undone]"), "Upload undone");
        assert.equal(await there(app, "[data-upload-last]"), false);
        assert.equal(await shop(app), before);
        await save(app, newItems);
        assert.equal(await there(app, QUESTION), false, "it does not count as uploaded before");
        assert.deepEqual((await items(app)).Tea, [500, 400, 7]);
      });

      await t.test("a new item that was sold, and one that was counted, stay; the third goes", async () => {
        await app.open("shop", 412, 915);
        await uploadItems(app, newItems);
        await app.evaluate(`window.__sell("Tea", 2)`);
        await undo(app, [back(2), stay(1)]);
        let now = await items(app);
        assert.deepEqual([now.Tea, now.Eggs, now.Oil], [[500, 400, 5], undefined, undefined]);

        await app.open("shop", 412, 915);
        await uploadItems(app, newItems);
        await app.evaluate(`window.__sell("Tea", 2).then(() => window.__count("Eggs", 29))`);
        await undo(app, [back(1), stay(2)]);
        now = await items(app);
        assert.deepEqual([now.Tea, now.Eggs, now.Oil], [[500, 400, 5], [300, null, 29], undefined]);
      });

      await t.test("a price changed by hand since stays, the cost goes back; goods with enough left go back, with too little they stay", async () => {
        await app.open("shop", 412, 915);
        await uploadStock(app, stock);
        // Milo had 12 and got 24; Rice had 5 and got 10.
        await app.evaluate(`window.__price("Milo tin", 2700).then(() => window.__sell("Milo tin", 12)).then(() => window.__sell("Rice", 6))`);
        await undo(app, [back(2), stay(1)]);
        const now = await items(app);
        assert.deepEqual([now["Milo tin"], now.Soap, now.Rice], [[2700, 1800, 0], [600, 400, 0], [450, 310, 9]]);
      });

      await t.test("nothing can go back: no question, one line that says so", async () => {
        await app.open("shop", 412, 915);
        await uploadStock(app, folder.file("one.csv", stockCsv([["Milo tin", "24", "", ""]])));
        await app.evaluate(`window.__count("Milo tin", 30)`);
        const before = await shop(app);
        await undoButton(app);
        await press(app, "[data-upload-undo]");
        assert.equal(await waitFor(() => text(app, "[data-upload-problem]"), "the line"), CANNOT);
        assert.equal(await there(app, QUESTION), false);
        assert.equal(await shop(app), before);
      });

      await t.test("something is sold while the question is open: nothing is undone, and the question has the new numbers", async () => {
        await app.open("shop", 412, 915);
        await uploadItems(app, newItems);
        assert.deepEqual(await ask(app), [back(3)]);
        await app.evaluate(`window.__sell("Tea", 1)`);
        const before = await shop(app);
        await press(app, `${QUESTION} [data-question-pair] button:last-child`);
        await waitFor(async () => (await lines(app)).length === 2, "the new numbers");
        assert.deepEqual(await lines(app), [back(2), stay(1)]);
        assert.equal(await shop(app), before);
        await waitFor(() => app.evaluate(`!document.querySelector("${QUESTION} button:disabled")`), "the buttons again");
        await press(app, `${QUESTION} [data-question-pair] button:last-child`);
        await undone(app);
        assert.deepEqual(Object.keys(await items(app)).filter((name) => ["Tea", "Eggs", "Oil"].includes(name)), ["Tea"]);
      });

      await t.test("two uploads, undone one after the other from the card: the shop as before the first", async () => {
        await app.open("shop", 1280, 800);
        const before = await shop(app);
        await uploadStock(app, stock);
        await app.click("^Done$");
        await uploadStock(app, folder.file("second.csv", stockCsv([["Milo tin", "6", "19.00", "28.00"]])));
        await app.click("^Done$");
        await openUploadStock(app);
        await undoButton(app);
        assert.match(await text(app, "[data-upload-last]"), / · 1 item saved/);
        await undo(app, [back(1)]);
        await waitFor(async () => (await text(app, "[data-upload-last]"))?.includes("4 items saved"), "the card of the first upload");
        assert.deepEqual((await items(app))["Milo tin"], [2600, 1850, 36]);
        await undo(app, [back(3)]);
        await waitFor(async () => !(await there(app, "[data-upload-last]")), "no card");
        assert.equal(await shop(app), before);
      });

      await t.test("a person who becomes a salesperson sees no button and no card", async () => {
        await app.open("shop", 1280, 800);
        await uploadItems(app, newItems);
        await undoButton(app);
        await app.evaluate(`window.__become("salesperson")`);
        await waitFor(async () => !(await there(app, "[data-upload-undo]")), "no button");
        assert.equal(await there(app, "[data-upload-last]"), false);
      });

      await t.test("without a network: the undo works, and what it changed waits to be sent", async () => {
        await app.open("shop", 412, 915);
        const before = await shop(app);
        await app.send("Network.enable");
        await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        try {
          await uploadStock(app, stock);
          await undo(app, [back(3)]);
          assert.equal(await shop(app), before);
        } finally {
          await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        }
      });

      await t.test("another phone sold an uploaded item before it heard of the undo: it goes from its items, the sale stays", async () => {
        await app.open("shop", 412, 915);
        await uploadItems(app, newItems);
        const uploaded = await app.evaluate("window.__sendAll()");
        await undo(app, [back(3)]);
        const afterUndo = await app.evaluate("window.__sendAll()");

        await app.open("otherPhone", 412, 915);
        await app.evaluate(`window.__receive(${JSON.stringify(uploaded)})`);
        await app.evaluate(`window.__sell("Tea", 2)`);
        await app.evaluate(`window.__receive(${JSON.stringify(afterUndo)})`);
        const there2 = await items(app);
        assert.deepEqual([there2.Tea, there2.Eggs, there2.Oil], [undefined, undefined, undefined]);
        const seller = await shop(app);
        const everything = await app.evaluate("window.__sendAll()");
        await app.tab("Home");
        await waitFor(() => app.evaluate(`document.querySelector("main").innerText.includes("₵10.00")`), "the sale on Home");

        // The first phone, once the sale reaches it.
        await app.open("otherPhone", 412, 915);
        await app.evaluate(`window.__receive(${JSON.stringify(afterUndo)})`);
        await app.evaluate(`window.__receive(${JSON.stringify(everything)})`);
        assert.equal(await shop(app), seller, "both phones show the same");
      });
    });
  } finally {
    clean(folder);
  }
});

// With the app's real start: the app closed and opened again, and the switch to another shop.
test("after the app was closed the card is there; another shop has none of its own", options(300_000), async () => {
  const folder = uploadFolder();
  const path = folder.file("stock.csv", stockCsv([["Milo tin", "24", "18.50", ""]]));
  try {
    await withEdgeApp({ seeds: { twoShops: SEEDS.twoShops }, eachLoad: EACH_LOAD, startUp: true }, async (app) => {
      await app.open("twoShops", 1280, 800);
      const ready = () => waitFor(() => there(app, "[data-side-nav]"), "the app");
      await ready();
      const before = await shop(app);
      await uploadStock(app, path);
      await app.reload();
      await ready();

      const switchTo = async (name) => {
        // After a reload the block comes only once the shops are read: wait until it shows, and click it in the same step.
        await waitFor(() => app.evaluate(`(() => { const block = document.querySelector("[data-side-shop-block]"); if (!block?.getClientRects().length) return false; block.click(); return true; })()`), `the shop block in the sidebar to show, to switch to ${name}`, 15_000);
        await waitFor(() => app.evaluate(`(() => { const row = [...document.querySelectorAll("[data-shop-row]")].find((el) => el.textContent.includes(${JSON.stringify(name)})); if (!row) return false; (row.matches("button") ? row : row.querySelector("button")).click(); return true; })()`), `${name} in the list`);
        await waitFor(async () => (await text(app, "[data-side-shop-block]"))?.includes(name), name);
        await sleep(500);
      };
      await switchTo("Adum shop");
      await openUploadStock(app);
      assert.equal(await text(app, "[data-upload-shop]"), "Going into Adum shop");
      await sleep(400);
      assert.equal(await there(app, "[data-upload-last]"), false);

      await switchTo("Kejetia shop");
      await openUploadStock(app);
      await undo(app, [back(1)]);
      assert.equal(await shop(app), before);
    });
  } finally {
    clean(folder);
  }
});
