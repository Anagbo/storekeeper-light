import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, csv, refusal, savedItems, step, text, tileCounts, uploadFolder } from "./helpers/uploadScreen.js";
import { openStockArrived, openUploadStock, stockCsv, stockShop, typeInto } from "./helpers/uploadStock.js";

// Upload stock (96) the whole way in a real browser, with real files: chosen, checked, saved and read back from the phone,
// beside the same delivery typed on Stock arrived (80). The sizes are in uploadStockSizesEdge.test.js, no network in
// offlineScreensEdge.test.js.

const EXTRA = Array.from({ length: 12 }, (_, index) => `Extra ${String(index + 1).padStart(2, "0")}`);
const SEEDS = {
  shop: stockShop(),
  salesperson: stockShop({ role: "salesperson" }),
  more: `${stockShop()}
    for (const name of ${JSON.stringify(EXTRA)}) await createProduct({ name, pricePesewas: 1000, costPricePesewas: 700, unit: "piece", stock: { trackStock: true, unit: "piece", countedQuantityMilli: 5000 } });`,
  // Another phone of the shop, before its first sync.
  otherPhone: `
    const shopId = await openFreshShop();
    await setPreference("sellMode", "items");
    await becomeRole(shopId, "owner");`,
  twoShops: `
    const shopId = await openFreshShop();
    await setPreference("sellMode", "items");
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    await createProduct({ name: "Milo tin", pricePesewas: 2500, costPricePesewas: 1800, unit: "piece", stock: { trackStock: true, unit: "piece", countedQuantityMilli: 12000 } });
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });`
};

// What is on the phone, in the names of the items; a sale; everything as the server would give it to another phone.
const EACH_LOAD = `
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { getItemProfit } = await import("./src/lib/itemProfit.js");
  const { applyPullPage } = await import("./src/sync/pull.js");
  const { eventToWire, thingToWire } = await import("./src/sync/wire.js");
  window.__files = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    window.__files.push(fetch(this.href).then((answer) => answer.text()).then((text) => ({ name: this.download, text })));
  };
  window.__phone = async () => {
    const items = await db.products.toArray();
    const nameOf = Object.fromEntries(items.map(({ id, name }) => [id, name]));
    const came = (await db.stockEvents.toArray()).filter(({ kind }) => kind === "in");
    return {
      items: Object.fromEntries(items.map((item) => [item.name, [item.defaultPricePesewas, item.cost_price_pesewas ?? null, item.trackStock ? item.onHandMilli / 1000 : null]])),
      deliveries: new Set(came.map(({ deliveryId }) => deliveryId)).size,
      came: came.map((event) => [nameOf[event.productId], event.signedQuantityMilli / 1000, event.unitCostPesewas ?? null, event.arrivedAt ?? null]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      profit: getItemProfit(await db.transactions.toArray(), items).profitPesewas
    };
  };
  window.__sell = async (name, count) => {
    const item = (await db.products.toArray()).find((one) => one.name === name);
    await recordCashSale({ amountPesewas: item.defaultPricePesewas * count, saleItems: [{ productId: item.id, name, quantityMilli: count * 1000, unit: item.unit, unitPricePesewas: item.defaultPricePesewas }] });
    return true;
  };
  window.__sendAll = async () => {
    const things = (await db.products.toArray()).map((item) => {
      const changes = thingToWire("products", item);
      const thing = { id: item.id, shopId: item.shopId, kind: changes[0].kind, data: {}, fieldClock: {}, updatedAt: item.updatedAt, deletedAt: item.deletedAt ?? null };
      for (const { at, deviceId, changes: fields } of changes) for (const [field, value] of Object.entries(fields)) { thing.data[field] = value; thing.fieldClock[field] = { t: at, d: deviceId }; }
      return thing;
    });
    return { things, events: (await db.stockEvents.toArray()).map((event) => eventToWire("stockEvents", event)), cursor: 1, hasMore: false };
  };
  window.__receive = (page) => applyPullPage(currentShopDatabase(), page);`;

const two = (n) => String(n).padStart(2, "0");
const daysAgo = (days) => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days); };
const typedDay = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const shownDay = (date) => `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;

const phone = (app) => app.evaluate("window.__phone()");
const saveButton = (app) => text(app, "[data-upload-save]");
const saveSays = (app, words) => waitFor(async () => (await saveButton(app)) === words, words);
const question = (app) => waitFor(() => text(app, "[role=alertdialog]"), "the question");
const noQuestion = (app) => waitFor(() => app.evaluate(`!document.querySelector("[role=alertdialog]")`), "no question");
const boxes = (app) => app.evaluate(`Object.fromEntries([...document.querySelectorAll("[data-upload-tick]")].map((box) => [box.dataset.uploadTick, box.getAttribute("aria-checked")]))`);
const steps = (app) => app.evaluate(`Object.fromEntries([...document.querySelectorAll("[data-upload-row]")].map((row) => [row.dataset.uploadRow, row.querySelector("[data-before-after]")?.textContent ?? null]))`);
const press = (app, selector) => app.evaluate(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
// A day in the browser's own date input, as its calendar gives it.
const setDay = (app, selector, date) => app.evaluate(`(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(typedDay(date))});
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`);
const DAY = `[data-field-exempt="arrivedOn"]`;
async function check(app, path) {
  await chooseFile(app, path);
  await step(app, "check");
  await sleep(80);
}
const clean = (folder) => rmSync(folder.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
const options = (timeout) => ({ skip: browser ? false : "no browser", timeout });

test("Upload stock, the whole way with real files", options(600_000), async (t) => {
  const folder = uploadFolder();
  const one = folder.file("one.csv", stockCsv([["Milo tin", "24", "18.50", ""]]));
  try {
    await withEdgeApp({ seeds: SEEDS, eachLoad: EACH_LOAD }, async (app) => {
      await t.test("20 rows with costs and prices: what is ticked is one delivery of that day, what is not ticked writes nothing", async () => {
        const day = daysAgo(3);
        const path = folder.file("twenty.csv", stockCsv([
          ["Milo tin", "24", "18.50", ""], ["Bread", "40", "3.20", "5.00"], ["Soap", "48", "4.50", ""], ["Soap", "12", "", ""],
          ["Tyre 265/65R17", "8", "980.00", "125.00"], ["Sugar", "50.5", "2.20", ""], ["Rice", "10", "3.10", "4.50"], ["Kerosine", "3.5", "7.80", ""],
          ...EXTRA.map((name) => [name, "10", "8.00", ""])
        ]));
        await app.open("more", 412, 915);
        const before = await phone(app);
        await openUploadStock(app);
        await setDay(app, DAY, day);
        await check(app, path);
        assert.match(await text(app, "[data-upload-shop]"), new RegExp(`Arrived on ${shownDay(day)}$`));
        assert.deepEqual(await tileCounts(app), { all: "20", ready: "18", changed: "2", leftOut: "0" });
        // Row 3 Bread and 8 Rice: new prices. 4 and 5: the soap twice. 6: the tyre, ten times too low.
        assert.deepEqual(await boxes(app), { 3: "true", 4: "true", 5: "true", 6: "false", 8: "true" });
        const shown = await steps(app);
        assert.deepEqual([shown[2], shown[4], shown[5]], ["12 → 36", "0 → 48", "48 → 60"], "the second row of an item counts on");
        assert.equal(await saveButton(app), "Save 19 items");
        await press(app, '[data-upload-tick="3"]');
        await saveSays(app, "Save 18 items");
        assert.deepEqual(await phone(app), before, "nothing is saved before Save");
        await app.evaluate(`(document.querySelector("[data-upload-save]").click(), document.querySelector("[data-upload-save]")?.click(), true)`);
        await step(app, "saved");
        await sleep(300);
        assert.equal(await text(app, "[data-upload-saved] h2"), "18 items saved");

        const { items, deliveries, came } = await phone(app);
        assert.equal(deliveries, 1, "a double press is one delivery");
        assert.equal(came.length, 18);
        assert.deepEqual([...new Set(came.map(([, , , arrivedAt]) => arrivedAt))], [day.getTime()]);
        assert.deepEqual(items.Bread, before.items.Bread, "no goods, no price and no cost of a row without its tick");
        assert.deepEqual(items["Tyre 265/65R17"], before.items["Tyre 265/65R17"], "nor of the wrong price");
        assert.deepEqual([items["Milo tin"], items.Soap, items.Sugar, items.Rice, items.Kerosine], [[2500, 1850, 36], [600, 450, 60], [300, 220, 56.5], [450, 310, 15], [1000, 780, 10]]);
        for (const name of EXTRA) assert.deepEqual(items[name], [1000, 800, 15], name);

        assert.equal(await text(app, "[data-upload-left-out] h3"), "2 rows left out");
        await app.click("^Download rows left out$");
        const [left] = await app.evaluate("Promise.all(window.__files)");
        const [, ...rows] = left.text.trim().split("\r\n");
        assert.equal(rows.length, 2);
        assert.ok(rows[0].startsWith("Bread,40,3.20,5.00,") && rows[0].includes("Price was ₵4.00, now ₵5.00"), rows[0]);
        assert.ok(rows[1].startsWith("Tyre 265/65R17,8,980.00,125.00,") && rows[1].includes("Price was ₵1,250.00, now ₵125.00"), rows[1]);
      });

      await t.test("the same delivery typed on Stock arrived: the same stock, costs, prices, profit and Deliveries", async () => {
        const day = daysAgo(2);
        const cells = [["Milo tin", "24", "18.50", ""], ["Soap", "48", "4.50", "7.00"], ["Rice", "10", "", ""], ["Kerosine", "3.5", "7.80", ""]];
        const after = async () => {
          await app.evaluate(`window.__sell("Milo tin", 5).then(() => window.__sell("Soap", 3))`);
          const found = await phone(app);
          await app.tab("Items");
          // In the list of all items Milo may be behind Show more.
          await waitFor(() => app.evaluate(`(() => {
            const row = [...document.querySelectorAll("main button")].find((button) => button.offsetParent && button.textContent.trim().startsWith("Milo tin"));
            (row ?? document.querySelector("[data-show-more]"))?.click();
            return !!row;
          })()`), "Milo in the list of items");
          await app.click("^Deliveries$");
          await waitFor(() => app.evaluate(`!!document.querySelector("[data-delivery]")`), "the deliveries of Milo");
          return { ...found, cards: await app.evaluate(`[...document.querySelectorAll("[data-delivery]")].map((card) => card.textContent.replace(/\\s+/g, " ").trim())`) };
        };

        await app.open("shop", 412, 915);
        await openStockArrived(app);
        for (const [name, quantity, cost, price] of cells) {
          const line = `[data-stock-line="${name}"]`;
          await app.click(`^${name}, `);
          await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(line)})`), `the line of ${name}`);
          await typeInto(app, `${line} input`, quantity);
          if (cost) await typeInto(app, `${line} [data-line-cost] input`, cost);
          if (price) await typeInto(app, `${line} [data-line-price] input`, price);
        }
        await setDay(app, `[data-arrived-on] ${DAY}`, day);
        await app.click("^Save · 4 items$");
        await waitFor(async () => (await phone(app)).came.length === 4, "the typed delivery");
        const typed = await after();

        await app.open("shop", 412, 915);
        await openUploadStock(app);
        await setDay(app, DAY, day);
        await check(app, folder.file("same.csv", stockCsv(cells)));
        await saveSays(app, "Save 4 items");
        await app.click("^Save 4 items$");
        await step(app, "saved");
        await app.click("^Done$");
        const uploaded = await after();

        assert.deepEqual(uploaded, typed);
        assert.deepEqual([uploaded.items["Milo tin"], uploaded.items.Soap], [[2500, 1850, 31], [700, 450, 45]]);
        assert.equal(uploaded.profit, 5 * 650 + 3 * 250);
        assert.ok(uploaded.cards.some((card) => card.includes(shownDay(day)) && card.includes("24")), JSON.stringify(uploaded.cards));
      });

      await t.test("the same file again: asked on this phone, and on another one after a sync", async () => {
        await app.open("shop", 412, 915);
        const milo = async () => (await phone(app)).items["Milo tin"][2];
        await openUploadStock(app);
        await check(app, one);
        await app.click("^Save 1 item$");
        await step(app, "saved");
        assert.equal(await milo(), 36);
        const everything = await app.evaluate("window.__sendAll()");
        await app.click("^Done$");

        const again = async () => {
          await openUploadStock(app);
          await check(app, one);
          assert.equal((await steps(app))[2], "36 → 60");
          await app.click("^Save 1 item$");
          const asked = await question(app);
          assert.ok(asked.includes(`This file was uploaded before, on ${shownDay(daysAgo(0))}. Upload it again?`) && asked.includes("The quantities will be added again."), asked);
          await app.click("^Cancel$");
          await noQuestion(app);
          assert.equal(await milo(), 36, "Cancel saves nothing");
          await app.click("^Save 1 item$");
          await question(app);
          await app.click("^Upload again$");
          await step(app, "saved");
          const found = await phone(app);
          assert.deepEqual([found.items["Milo tin"][2], found.deliveries], [60, 2]);
        };
        await again();
        await app.open("otherPhone", 412, 915);
        await app.evaluate(`window.__receive(${JSON.stringify(everything)})`);
        assert.equal(await milo(), 36, "the other phone has the items and the first upload");
        await again();
      });

      await t.test("an items file is refused with the way to go", async () => {
        await app.open("shop", 412, 915);
        await openUploadStock(app);
        await chooseFile(app, folder.file("items.csv", csv([["Milo tin", "25.00", "18.00", "", "", ""]])));
        assert.equal(await refusal(app), "This is an items file. Use Upload items.");
        assert.equal((await phone(app)).came.length, 0);
      });

      await t.test("a salesperson: Stock arrived without Upload stock", async () => {
        for (const [width, height] of [[412, 915], [1280, 800]]) {
          await app.open("salesperson", width, height);
          await openStockArrived(app);
          assert.equal(await app.evaluate(`document.querySelectorAll("[data-upload-stock]").length`), 0, `${width}`);
        }
      });
    });
  } finally {
    clean(folder);
  }
});

// With the app's real start, for the switch to another shop, which starts the app again in that shop.
test("during the check another shop is asked about first, and neither shop gets anything", options(300_000), async () => {
  const folder = uploadFolder();
  const path = folder.file("stock.csv", stockCsv([["Milo tin", "24", "18.50", ""]]));
  try {
    await withEdgeApp({ seeds: { twoShops: SEEDS.twoShops }, eachLoad: EACH_LOAD, startUp: true }, async (app) => {
      await app.open("twoShops", 1280, 800);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-side-nav]")`), "the app");
      await openUploadStock(app);
      assert.equal(await text(app, "[data-upload-shop]"), "Going into Kejetia shop");
      await check(app, path);
      const toAdum = async () => {
        await press(app, "[data-side-shop-block]");
        await waitFor(() => app.evaluate(`(() => { const row = [...document.querySelectorAll("[data-shop-row]")].find((el) => el.textContent.includes("Adum shop")); if (!row) return false; (row.matches("button") ? row : row.querySelector("button")).click(); return true; })()`), "Adum shop in the list");
        await question(app);
      };
      await toAdum();
      await app.click("^Stay$");
      assert.equal(await saveButton(app), "Save 1 item");
      const kept = await phone(app);
      assert.deepEqual([kept.items["Milo tin"], kept.deliveries], [[2500, 1800, 12], 0]);
      await toAdum();
      await app.click("^Switch$");
      // Adum shop is new: it starts with its first questions.
      await waitFor(() => app.evaluate(`!document.querySelector("[data-upload-list]") && document.body.innerText.includes("Adum shop") && document.body.innerText.includes("How do you want to sell?")`), "the other shop");
      const adum = await phone(app);
      assert.deepEqual([adum.items, adum.deliveries], [{}, 0]);
      assert.deepEqual(await savedItems(app), { "Milo tin": { price: 2500, cost: 1800 } }, "in both shops together");
    });
  } finally {
    clean(folder);
  }
});
