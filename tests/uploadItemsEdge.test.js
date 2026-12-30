import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { templateText } from "../src/upload/template.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { chooseFile, csv, HEADING, newRows, openUpload, refusal, savedItems, shopItems, step, text, tileCounts, uploadFolder } from "./helpers/uploadScreen.js";

// Upload items (95) the whole way in a real browser, with real files: chosen, checked, saved and read back from the
// phone. The sizes are in uploadItemsSizesEdge.test.js, no network in offlineScreensEdge.test.js.

const SEEDS = {
  shop: shopItems(7),
  salesperson: shopItems(7, { role: "salesperson" }),
  twoShops: `
    const shopId = await openFreshShop();
    await setPreference("sellMode", "items");
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    await createProduct({ name: "Milo", pricePesewas: 1000 });
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });`
};
// The shop's data for a change made elsewhere, the files given to the phone, and every write that can change an item.
const EACH_LOAD = `
  window.__db = db;
  window.__files = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    window.__files.push(fetch(this.href).then((answer) => answer.arrayBuffer()).then((bytes) => ({ name: this.download, text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) })));
  };
  window.__writes = 0;
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    if (mode === "readwrite" && [stores].flat().includes("products")) window.__writes += 1;
    return transaction.call(this, stores, mode, ...rest);
  };`;

const saveButton = (app) => text(app, "[data-upload-save]");
const press = (app, selector) => app.evaluate(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
const question = (app) => waitFor(() => text(app, "[role=alertdialog] #leave-draft-question"), "the question");
const files = (app) => app.evaluate("Promise.all(window.__files)");
async function check(app, path) {
  await chooseFile(app, path);
  await step(app, "check");
  await sleep(80);
}

test("Upload items, the whole way with real files", { skip: browser ? false : "no browser", timeout: 600_000 }, async (t) => {
  const folder = uploadFolder();
  const cells = [["Bread", "5.00", "4.00", "10", "", "2"], ["Milo", "12.00", "8.00", "", "", ""], ["Rice", "11.00", "8.00", "", "", ""], ["=Tin", "abc", "", "", "", ""]];
  const comma = folder.file("comma.csv", csv(cells));
  const excel = folder.file("really-excel.csv", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0, 8, 0, 0, 0, 33, 0]));
  const stock = folder.file("stock.csv", templateText("stock"));
  try {
    await withEdgeApp({ seeds: SEEDS, eachLoad: EACH_LOAD }, async (app) => {
      await t.test("comma: the ticked change is saved, the unticked one is not, and a double press saves once", async () => {
        await app.open("shop", 412, 915);
        await openUpload(app);
        await check(app, comma);
        assert.deepEqual(await tileCounts(app), { all: "4", ready: "1", changed: "2", leftOut: "1" });
        assert.equal(await app.evaluate(`document.activeElement.textContent`), "Check your items", "the new title has the focus");
        assert.equal(await app.evaluate(`!!document.querySelector("[data-tab-bar]")`), false, "the two buttons take the place of the bar");
        assert.equal(await saveButton(app), "Save 1 item", "no change is ticked at first");
        // Row 3 is Milo; row 4, Rice, stays unticked. By keyboard.
        await app.evaluate(`(document.querySelector('[data-upload-tick="3"]').focus(), true)`);
        await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 });
        await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        await waitFor(async () => (await saveButton(app)) === "Save 2 items", "the ticked row counts");
        assert.deepEqual(await app.evaluate(`(() => { const tick = document.querySelector('[data-upload-tick="3"]'); return [tick.getAttribute("role"), tick.getAttribute("aria-checked"), tick.getAttribute("aria-label"), document.getElementById(tick.getAttribute("aria-describedby")).textContent]; })()`), ["checkbox", "true", "Milo", "Price was ₵10.00, now ₵12.00"]);
        await app.evaluate(`(window.__writes = 0, document.querySelector("[data-upload-save]").click(), document.querySelector("[data-upload-save]").click(), true)`);
        await step(app, "saved");
        await sleep(300);
        assert.equal(await app.evaluate("window.__writes"), 1, "one save");
        assert.equal(await app.evaluate(`document.activeElement.textContent`), "2 items saved", "the result has the focus, so it is read once");
        assert.equal(await app.evaluate(`document.querySelectorAll("[data-upload-saved] [role=status], [data-upload-saved] [role=alert], [data-upload-saved] [aria-live]").length`), 0);
        const saved = await savedItems(app);
        assert.deepEqual([saved.Bread, saved.Milo, saved.Rice], [{ price: 500, cost: 400 }, { price: 1200, cost: 800 }, { price: 1000, cost: 800 }]);
        assert.equal(saved["=Tin"], undefined);
      });

      await t.test("the rows left out: downloaded, corrected and uploaded", async () => {
        await app.click("^Download rows left out$");
        const [left] = await files(app);
        assert.equal(left.name, "Rows left out.csv");
        assert.equal(left.text, `\ufeff${HEADING.join(",")},Reason\r\n'=Tin,abc,,,,,Price is not clear\r\n`);
        await app.click("^Done$");
        await openUpload(app);
        await check(app, folder.file("corrected.csv", left.text.replace("abc", "7.00")));
        await app.click("^Save 1 item$");
        await step(app, "saved");
        assert.deepEqual((await savedItems(app))["=Tin"], { price: 700, cost: null });
        assert.equal(await app.evaluate(`!!document.querySelector("[data-upload-left-out]")`), false);
      });

      await t.test("the same file again: asked with its date; Cancel saves nothing, Upload again saves", async () => {
        await app.click("^Done$");
        await app.evaluate(`window.__db.products.toArray().then((all) => window.__db.products.update(all.find(({ name }) => name === "Milo").id, { defaultPricePesewas: 900 })).then(() => true)`);
        await openUpload(app);
        await check(app, comma);
        await press(app, '[data-upload-tick="3"]');
        await app.click("^Save 1 item$");
        assert.match(await question(app), /^This file was uploaded before, on \d\d\/\d\d\/\d{4}\. Upload it again\?$/);
        await app.click("^Cancel$");
        await waitFor(() => app.evaluate(`!document.querySelector("[role=alertdialog]")`), "no question");
        assert.equal((await savedItems(app)).Milo.price, 900, "Cancel saves nothing");
        await app.click("^Save 1 item$");
        await question(app);
        await app.click("^Upload again$");
        await step(app, "saved");
        assert.equal((await savedItems(app)).Milo.price, 1200);
      });

      await t.test("semicolons, and an item that changed since: the list is made again, with the ticks that still stand", async () => {
        await app.open("shop", 412, 915);
        await openUpload(app);
        await check(app, folder.file("semicolon.csv", csv([["Milo", "12,00", "8,00", "", "", ""], ["Rice", "11,50", "8,00", "", "", ""]], { separator: ";" })));
        await app.click("Changed$");
        await app.click("^Tick all changes$");
        await waitFor(async () => (await saveButton(app)) === "Save 2 items", "both ticked");
        await app.evaluate(`window.__db.products.toArray().then((all) => window.__db.products.update(all.find(({ name }) => name === "Milo").id, { defaultPricePesewas: 900 })).then(() => true)`);
        await app.click("^Save 2 items$");
        assert.equal(await waitFor(() => text(app, "[data-upload-problem]"), "the message"), "Some items changed. Check the list again.");
        assert.equal(await saveButton(app), "Save 1 item", "Rice keeps its tick, Milo changed");
        assert.equal(await app.evaluate(`document.querySelector('[data-upload-row="2"] [data-upload-reason]').textContent`), "Price was ₵9.00, now ₵12.00");
        await app.click("^Save 1 item$");
        await step(app, "saved");
        const saved = await savedItems(app);
        assert.deepEqual([saved.Milo.price, saved.Rice.price], [900, 1150]);
      });

      await t.test("look again: a box in each row, and what is not ticked is not saved", async () => {
        const boxes = () => app.evaluate(`Object.fromEntries([...document.querySelectorAll("[data-upload-tick]")].map((box) => [box.dataset.uploadTick, box.getAttribute("aria-checked")]))`);
        const space = async () => {
          await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 });
          await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        };
        // 2 and 3 are new and below their cost, 4 is ten times higher, 5 a plain change.
        const file = folder.file("look-again.csv", csv([["Tea", "5.00", "9.00", "", "", ""], ["Candle", "5.00", "9.00", "", "", ""], ["Milo", "100.00", "8.00", "", "", ""], ["Rice", "11.00", "8.00", "", "", ""]]));
        await app.open("shop", 412, 915);
        await openUpload(app);
        await check(app, file);
        assert.deepEqual(await tileCounts(app), { all: "4", ready: "3", changed: "1", leftOut: "0" });
        assert.deepEqual(await boxes(), { 2: "true", 3: "true", 4: "false", 5: "false" });
        assert.equal(await app.evaluate(`Math.max(...[...document.querySelectorAll("[data-upload-row]")].map((row) => row.querySelectorAll("[role=checkbox]").length))`), 1, "never two boxes in a row");
        assert.equal(await saveButton(app), "Save 2 items");
        await app.click("Changed$");
        await app.click("^Tick all changes$");
        await waitFor(async () => (await saveButton(app)) === "Save 3 items", "the plain change");
        await app.click("^All");
        assert.deepEqual(await boxes(), { 2: "true", 3: "true", 4: "false", 5: "true" });
        // By keyboard, with what a screen reader says of it.
        await app.evaluate(`(document.querySelector('[data-upload-tick="2"]').focus(), true)`);
        await space();
        await waitFor(async () => (await saveButton(app)) === "Save 2 items", "Tea does not count");
        assert.deepEqual(await app.evaluate(`(() => { const box = document.activeElement; return [box.getAttribute("role"), box.getAttribute("aria-checked"), box.getAttribute("aria-label"), document.getElementById(box.getAttribute("aria-describedby")).textContent]; })()`), ["checkbox", "false", "Tea", "Price is below cost"]);
        assert.match(await app.evaluate(`document.querySelector('[data-upload-row="2"]').textContent`), /Look again/, "it keeps its tag and its place");
        await app.click("^Save 2 items$");
        await step(app, "saved");
        const saved = await savedItems(app);
        assert.deepEqual([saved.Tea, saved.Candle, saved.Milo.price, saved.Rice.price], [undefined, { price: 500, cost: 900 }, 1000, 1100]);
        assert.equal(await app.evaluate(`window.__db.outbox.toArray().then((rows) => JSON.stringify(rows).includes("Tea"))`), false);
        assert.equal(await text(app, "[data-upload-left-out] h3"), "2 rows left out");
        await app.click("^Download rows left out$");
        const [left] = await files(app);
        assert.deepEqual(left.text.trim().split("\r\n").slice(1), ["Tea,5.00,9.00,,,,Price is below cost", 'Milo,100.00,8.00,,,,"Price was ₵10.00, now ₵100.00"']);
        // All unticked: nothing to save. The high price is saved once it is ticked.
        await app.click("^Done$");
        await openUpload(app);
        await check(app, folder.file("high.csv", csv([["Milo", "100.00", "8.00", "", "", ""]])));
        assert.deepEqual(await app.evaluate(`[document.querySelector("[data-upload-save]").disabled, document.querySelector("#upload-nothing").textContent]`), [true, "Nothing to save"]);
        await press(app, '[data-upload-tick="2"]');
        await app.click("^Save 1 item$");
        await step(app, "saved");
        assert.equal((await savedItems(app)).Milo.price, 10_000);
      });

      await t.test("files that are refused, and 500 rows but not 501", async () => {
        await app.open("shop", 412, 915);
        await openUpload(app);
        for (const [path, reason] of [
          [excel, "This is not a CSV file. In Excel, choose Save as, then CSV"],
          [stock, "This is a stock file. Use Upload stock."],
          [folder.file("many.csv", csv(newRows(501))), "Too many rows. Use at most 500 in one file"]
        ]) {
          await chooseFile(app, path);
          await waitFor(async () => (await refusal(app)) === reason, reason);
          assert.equal(await app.evaluate(`[...document.querySelectorAll("main button")].some((button) => button.textContent.trim() === "Choose file" && !button.disabled)`), true, "the button stays");
        }
        await check(app, folder.file("most.csv", csv(newRows(500))));
        await app.click("^Save 500 items$");
        await step(app, "saved");
        assert.equal(await text(app, "[data-upload-saved] h2"), "500 items saved");
        assert.equal(Object.keys(await savedItems(app)).length, 507);
      });

      await t.test("the example file: unchanged both rows are left out and nothing can be saved; with an own row, or a price changed", async () => {
        const SAYS = "This is an example row. Change it to your own item.";
        const rows = () => app.evaluate(`[...document.querySelectorAll("[data-upload-row]")].map((row) => [row.dataset.uploadGroup, row.querySelector("[data-upload-reason]")?.textContent ?? ""])`);
        const example = async (name, change) => {
          await app.open("shop", 412, 915);
          await openUpload(app);
          await app.click("^Download example file$");
          const [file] = await files(app);
          assert.equal(file.name, "Upload items.csv");
          await check(app, folder.file(name, change(file.text)));
        };
        await example("example.csv", (text) => text);
        assert.deepEqual(await tileCounts(app), { all: "2", ready: "0", changed: "0", leftOut: "2" });
        assert.deepEqual(await rows(), [["leftOut", `Row 2: ${SAYS}`], ["leftOut", `Row 3: ${SAYS}`]]);
        assert.deepEqual(await app.evaluate(`[document.querySelector("[data-upload-save]").disabled, document.querySelector("#upload-nothing").textContent]`), [true, "Nothing to save"]);

        await example("example-and-own.csv", (text) => `${text}Bread,5.00,,,,\r\n`);
        assert.deepEqual(await tileCounts(app), { all: "3", ready: "1", changed: "0", leftOut: "2" });
        await app.click("^Save 1 item$");
        await step(app, "saved");
        assert.equal(await text(app, "[data-upload-left-out] h3"), "2 rows left out");
        assert.equal(await app.evaluate(`[...document.querySelectorAll("main button")].some((button) => /Download/.test(button.textContent))`), false, "nothing to download: only example rows");
        const saved = await savedItems(app);
        assert.deepEqual([saved.Bread?.price, saved["Rice 5 kg"], saved["Cooking oil 1 litre"]], [500, undefined, undefined]);

        await example("example-changed.csv", (text) => text.replace("95.50", "99.00"));
        assert.deepEqual(await tileCounts(app), { all: "2", ready: "1", changed: "0", leftOut: "1" });
        await app.click("^Save 1 item$");
        await step(app, "saved");
        assert.equal((await savedItems(app))["Rice 5 kg"].price, 9900);
      });

      await t.test("a file without a filled row is refused; Back on the list asks and goes to Choose file", async () => {
        await app.open("shop", 412, 915);
        await openUpload(app);
        await chooseFile(app, folder.file("headings.csv", `${HEADING.join(",")}\r\n,,,,,\r\n`));
        assert.equal(await refusal(app), "No items in this file");
        await check(app, comma);
        await app.click("^Back$");
        assert.equal(await question(app), "Leave without saving?");
        await app.click("^Stay$");
        assert.equal(await saveButton(app), "Save 1 item");
        await app.evaluate("(history.back(), true)");
        assert.equal(await question(app), "Leave without saving?", "the phone's own back key");
        await app.click("^Leave$");
        await step(app, "choose");
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-list-end], [data-add-row]")`), "the Items list");
      });

      await t.test("a salesperson: nothing of it on Items", async () => {
        for (const [width, height] of [[412, 915], [1280, 800]]) {
          await app.open("salesperson", width, height);
          await app.tab("Items");
          await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-name]")`), "the items");
          assert.equal(await app.evaluate(`document.querySelectorAll("[data-upload-items], [data-starter-list], [data-list-end], [data-add-row]").length`), 0);
        }
      });

    });
  } finally {
    rmSync(folder.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

// With the app's real start: a reload, and the switch to another shop, which starts the app again in that shop.
test("during the check: a reload starts at Choose file, and another shop is asked about first and gets nothing", { skip: browser ? false : "no browser", timeout: 300_000 }, async () => {
  const folder = uploadFolder();
  const path = folder.file("items.csv", csv([["Bread", "5.00", "", "", "", ""], ["Milo", "12.00", "", "", "", ""]]));
  try {
    await withEdgeApp({ seeds: { twoShops: SEEDS.twoShops }, startUp: true }, async (app) => {
      await app.open("twoShops", 1280, 800);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-side-nav]")`), "the app");
      await openUpload(app);
      assert.equal(await text(app, "[data-upload-shop]"), "Going into Kejetia shop");
      await check(app, path);
      await app.reload();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-side-nav]")`), "the app after the reload");
      await sleep(300);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-upload-list]")`), false, "nothing of the file is kept");
      if (!(await app.evaluate(`!!document.querySelector("[data-upload-choose]")`))) await openUpload(app);
      await check(app, path);
      const toAdum = async () => {
        await press(app, "[data-side-shop-block]");
        await waitFor(() => app.evaluate(`(() => { const row = [...document.querySelectorAll("[data-shop-row]")].find((el) => el.textContent.includes("Adum shop")); if (!row) return false; (row.matches("button") ? row : row.querySelector("button")).click(); return true; })()`), "Adum shop in the list");
      };
      await toAdum();
      await question(app);
      await app.click("^Stay$");
      assert.equal(await saveButton(app), "Save 1 item");
      await toAdum();
      await question(app);
      await app.click("^Switch$");
      // Adum shop is new: it starts with its first questions.
      await waitFor(() => app.evaluate(`!document.querySelector("[data-upload-list]") && document.body.innerText.includes("Adum shop") && document.body.innerText.includes("How do you want to sell?")`), "the other shop");
      assert.deepEqual(Object.keys(await savedItems(app)), ["Milo"]);
    });
  } finally {
    rmSync(folder.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
