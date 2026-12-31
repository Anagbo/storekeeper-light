import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { basename } from "node:path";
import { test } from "node:test";
import { LIBRARY, workerList } from "../scripts/check-weight.mjs";
import { buildApp, createSite, WORKER_READY } from "./helpers/builtApp.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { has, mainHas, RICE_SHOP, saleStillThere, startSale } from "./helpers/edgeSale.js";
import { chooseFile, csv, newRows, openUpload, savedItems, shopItems, step, uploadFolder } from "./helpers/uploadScreen.js";
import { openStockArrived, openUploadStock, stockCsv } from "./helpers/uploadStock.js";

// The screens that are not in the first load (src/pos/lazyScreens.jsx), in the production build in real Edge at 340px:
// with no network after the first visit one screen of every group opens and the sale in progress stays; and a file that
// does not come says so, in the page area, and comes on Try again.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const NOT_REACHED = "Could not reach the server. Check your connection and try again.";

// Group file → a screen of it, opened as a person does.
const GROUPS = {
  MyMoney: async (app) => { await app.tab("Money"); await has(app, "[data-card=money-in]", "My money"); },
  analysisScreens: async (app) => {
    await app.tab("Money");
    await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "the More details row");
    await app.click("^What sells$");
    await has(app, "[data-download]", "What sells");
  },
  itemsGroup: async (app) => { await app.tab("Items"); await mainHas(app, "Rice", "Items, with Rice"); },
  peopleGroup: async (app) => { await app.tab("Owed"); await app.shows("Add debt$"); },
  recordsGroup: async (app) => { await app.menuRow("Today"); await mainHas(app, "Today’s transactions"); },
  settingsGroup: async (app) => { await app.menuRow("Settings"); await mainHas(app, "Shop name", "Settings"); },
  signInGroup: async (app) => { await app.menuRow("Sign in"); await mainHas(app, "Forgot your PIN?", "Sign in"); },
  SetupChecklistCard: async (app) => { await app.tab("Home"); await mainHas(app, "Set up your shop", "Home, with the setup card"); },
  // A sale on credit (rules_global.chunk_room): Who owes you, from the sale in progress.
  creditGroup: async (app) => {
    await app.tab("Sell");
    await app.click("^Next · ");
    await app.click("^Owe$");
    await app.click("^Next$");
    await app.shows("New person$");
  }
};
// The files of groups this page asked for.
const ASKED = `performance.getEntriesByType("resource").map(({ name }) => /\\/assets\\/(${Object.keys(GROUPS).join("|")})-[^/]+\\.js$/.exec(name)?.[1]).filter(Boolean)`;
const PAGE = `(() => {
  const main = document.querySelector("main");
  return { sideways: document.documentElement.scrollWidth > innerWidth, bar: !!document.querySelector("[data-tab-bar]")?.offsetParent || getComputedStyle(document.querySelector("[data-tab-bar]") ?? main).position === "fixed", empty: !main?.innerText.trim() };
})()`;

// One build for the whole file. Phone request is off in the app until it is set up on the server; it is on here, so that
// its screens (56 to 59) can be opened.
process.env.VITE_ENABLE_MOMO_PHONE_REQUEST = "true";
let built = null;
const theBuild = () => (built ??= buildApp());

test("every script and style of the build is in the offline list of every phone; only the spreadsheet library waits", { timeout: 300_000 }, async () => {
  const files = await theBuild();
  const everyPhone = new Set(workerList(files.get("/sw.js").toString("utf8")).filter(({ onDemand }) => !onDemand).map(({ url }) => `/${url}`));
  const code = [...files.keys()].filter((path) => /^\/assets\/.+\.(js|css)$/.test(path));
  for (const chunk of ["peopleGroup", "CreditScreens", "settingsGroup", "creditGroup", "saleGroup", "pbkdf2Js", "MoMoRequestScreens", "AccessLost", "ShopSwitcher", "LocalRecordsQuestion", "PlannedScreen", "returnsGroup", "i18n"]) assert.ok(code.some((path) => basename(path).startsWith(`${chunk}-`)), `${chunk} is a file of its own`);
  assert.deepEqual(code.filter((path) => !everyPhone.has(path) && !LIBRARY.test(basename(path))), [], "not kept on the phone");
});

// The owner's phone check (28 Dec 2026): Menu, Customers with no network. Two price levels, Rice at 5.00 and 4.00 at
// Wholesale, and Ama, who buys at Wholesale and owes.
const LEVEL_SHOP = `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  const rice = await createProduct({ name: "Rice", pricePesewas: 500 });
  await db.itemPrices.add({ id: "p-w", productId: rice.id, priceLevelId: "w", pricePesewas: 400, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await recordCreditSale({ amountPesewas: 300, name: "Ama", customerPriceLevelId: "w" });`;
// The files of the screens below: Customers, the customer form, Prices, the Sell customer sheet and a line's choices.
const NAMED = `performance.getEntriesByType("resource").map(({ name }) => /\\/assets\\/(peopleGroup|CreditScreens|settingsGroup|creditGroup)-[^/]+\\.js$/.exec(name)?.[1]).filter(Boolean)`;

test("no network after the first visit: Customers, a customer’s form, Prices, the Sell customer sheet and a line’s levels open; what is saved stays", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  await withEdgeApp({ seeds: { levels: LEVEL_SHOP }, site }, async (app) => {
    const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
    const gone = (selector) => waitFor(() => app.evaluate(`!${q(selector)}`), `${selector} to go`);
    const press = (selector, words = "") => waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => n.textContent.includes(${JSON.stringify(words)})); if (!el || el.disabled) return false; (el.closest("button") ?? el).click(); return true; })()`), `${selector} ${words}`);
    const reached = async (what) => assert.equal(await app.evaluate(`document.body.textContent.includes(${JSON.stringify(NOT_REACHED)})`), false, what);
    const openAma = async () => {
      await app.menuRow("Customers");
      await press("[data-customer-row]", "Ama");
      await has(app, "[data-customer-form]", "the customer’s form");
      await reached("Customers and the form");
    };

    await app.open("levels", 340, 740);
    await app.visit();
    await app.evaluate(WORKER_READY);
    site.offline = true;
    await app.visit();
    await startSale(app);
    assert.deepEqual(await app.evaluate(NAMED), [], "none of these screens was opened with a network");

    // The Sell customer sheet, then the line’s own levels.
    await press("[data-customer-tile]");
    await has(app, "[data-customer-sheet]", "the Sell customer sheet");
    await press("[data-person-name]", "Ama");
    await gone("[data-customer-sheet]");
    await app.shows("Next · ₵4\\.00$");
    await press("[data-sale-summary]");
    await press("button[data-line-tag]");
    await has(app, "[data-line-levels]", "the line unfolds");
    await press('[data-line-level="base"]');
    await gone("[data-line-levels]");
    await reached("the Sell sheet and the line");
    await app.evaluate("history.back(), true");
    await gone("[data-sale-sheet]");

    // A sale saved, a customer edited.
    await app.click("^Next · ₵5\\.00$");
    await app.click("^Cash$");
    await app.click("^Done$");
    await has(app, "[data-sale-strip]", "the sale is saved");
    await openAma();
    await app.evaluate(`(${q("[data-customer-form] input")}.focus(), true)`);
    await app.type("0241234567");
    await press('[data-customer-form] button[type="submit"]');
    await gone("[data-customer-form]");

    await app.menuRow("Settings");
    await app.click("^Prices");
    await has(app, "[data-price-level-row]", "Settings, Prices");
    await reached("Prices");
    assert.deepEqual([...new Set(await app.evaluate(NAMED))].sort(), ["CreditScreens", "creditGroup", "peopleGroup", "settingsGroup"], "all from the phone");

    // Opened again, still with no network: both are kept.
    await app.visit();
    await openAma();
    // Stored as +233…; the field shows it in the local form (rules_global.small_fixes_221 point 3).
    assert.equal(await app.evaluate(`${q("[data-customer-form] input")}.value`), "0241234567", "the customer’s phone is kept");
    await app.evaluate("history.back(), true");
    await gone("[data-customer-form]");
    await app.menuRow("Today");
    await mainHas(app, "₵5.00", "the sale in Today’s transactions");
  });
});

// Upload items (95): the screen, its reader and its save are files of their own, asked for when the screen is opened.
const UPLOAD_FILES = `[...new Set(performance.getEntriesByType("resource").map(({ name }) => /\\/assets\\/(UploadItems|readUpload|saveUpload)-[^/]+\\.js$/.exec(name)?.[1]).filter(Boolean))].sort()`;

test("no network after the first visit: a file is chosen, checked and saved on Upload items and on Upload stock", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  const folder = uploadFolder();
  try {
    await withEdgeApp({ seeds: { shop: shopItems(7) }, site }, async (app) => {
      await app.open("shop", 340, 740);
      await app.visit();
      await app.evaluate(WORKER_READY);
      site.offline = true;
      await app.visit();
      await has(app, "[data-tab-bar]", "the app");
      await app.tab("Items");
      await has(app, "[data-upload-items]", "Items");
      assert.deepEqual(await app.evaluate(UPLOAD_FILES), [], "nothing of the upload before it is opened");
      await openUpload(app);
      await chooseFile(app, folder.file("items.csv", csv([["Milo", "12.00", "8.00", "", "", ""], ...newRows(3)])));
      await step(app, "check");
      await app.click("^Save 3 items$");
      await step(app, "saved");
      assert.deepEqual(await app.evaluate(UPLOAD_FILES), ["UploadItems", "readUpload", "saveUpload"]);
      assert.deepEqual((await savedItems(app))["New item 003"], { price: 2500, cost: 1800 });

      // Upload stock (96), the same files of the build: 40 of each new item, and 24 more of one at another cost.
      await app.click("^Done$");
      await openUploadStock(app);
      await chooseFile(app, folder.file("stock.csv", stockCsv([["New item 003", "24", "19.00", "26.00"]])));
      await step(app, "check");
      assert.equal(await app.evaluate(`document.querySelector("[data-upload-row] [data-upload-arrived]").textContent`), "+24");
      await app.click("^Save 1 item$");
      await step(app, "saved");
      assert.deepEqual((await savedItems(app))["New item 003"], { price: 2600, cost: 1900 });

      // Undo this upload, a file of its own too; then the same delivery once more.
      const press = (selector) => waitFor(() => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`), selector);
      await press("[data-upload-undo]");
      await has(app, "[role=alertdialog] [data-undo-count]", "the question");
      assert.deepEqual(await app.evaluate(`performance.getEntriesByType("resource").filter(({ name }) => /\\/assets\\/undoUpload-[^/]+\\.js$/.test(name)).length`), 1, "asked for on the tap");
      await press("[role=alertdialog] [data-question-pair] button:last-child");
      await has(app, "[data-upload-undone]", "Upload undone");
      assert.deepEqual((await savedItems(app))["New item 003"], { price: 2500, cost: 1800 });
      await app.click("^Done$");
      await openUploadStock(app);
      await chooseFile(app, folder.file("stock.csv", stockCsv([["New item 003", "24", "19.00", "26.00"]])));
      await step(app, "check");
      await app.click("^Save 1 item$");
      await step(app, "saved");
      await app.click("^Done$");
      await openStockArrived(app);
      await app.click("^New item 003, ");
      assert.equal(await waitFor(() => app.evaluate(`document.querySelector('[data-stock-line="New item 003"] [data-before-after]')?.textContent.trim()`), "the line of the item"), "64 → 65");
    });
  } finally {
    rmSync(folder.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

// Weight run 2: what is drawn over the app, and the phone request of a MoMo payment. The net for a route with no screen
// (PlannedScreen) has no way to be opened in the app; it is in the offline list above, and tests/plannedScreenAndBoundary.
const OWNER_AUTH = (shops) => `{ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: ${shops}, phone: "+233244123456", name: "Ama" }`;
const OVERLAY_SEEDS = {
  removed: `
    const shopId = await openFreshShop();
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put({ key: "accessLost", reason: "removed_from_shop", shopId, shopName: "Kejetia shop", userId: "u-1", at: Date.now() });`,
  twoShops: `
    const shopId = await openFreshShop();
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });`,
  question: `
    const shopId = await openFreshShop();
    await recordCashSale({ amountPesewas: 700 });
    const shops = await import("./src/db/shops.js");
    const server = await shops.createShop("Adum shop");
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put(${OWNER_AUTH("[server.id]")});
    await rememberShopAccounts([server.id], { userId: "u-1", role: "owner" }, { replace: true });
    await shops.markPendingChoice(shopId);
    await shops.closeShop();`,
  phoneRequest: `${RICE_SHOP} await setPreference("paystackPayoutNumber", "0244123456");`
};
const openShops = async (app) => {
  await app.openMenu();
  await waitFor(() => app.evaluate(`(() => { const row = document.querySelector('button[data-account-row="shop"]'); row?.click(); return !!row; })()`), "the shop row of the account sheet");
};
const OVERLAYS = {
  AccessLost: { seed: "removed", open: (app) => has(app, "[data-access-lost] [data-access-lost-try-again]", "You were removed") },
  ShopSwitcher: { seed: "twoShops", open: async (app) => { await openShops(app); await has(app, "[data-shop-switcher]", "Your shops"); } },
  LocalRecordsQuestion: { seed: "question", open: (app) => has(app, "[data-local-records-question]", "the records question") },
  MoMoRequestScreens: {
    seed: "phoneRequest",
    open: async (app) => {
      await startSale(app);
      await app.click("^Next · ");
      await app.click("^MoMo$");
      await app.click("^Next$");
      // The tile looks the same before the saved payout number is read, and opens the set up screen until then.
      await app.shows("^ ?Phone request");
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      await app.click("^Phone request");
      await app.shows("^ ?Send request$");
    }
  }
};
const came = (app, file) => app.evaluate(`performance.getEntriesByType("resource").some(({ name }) => name.includes("/assets/${file}-"))`);
const SIDEWAYS = "document.documentElement.scrollWidth > innerWidth";

test("no network after the first visit: access lost, Your shops, the records question and a MoMo phone request open", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  await withEdgeApp({ seeds: OVERLAY_SEEDS, site }, async (app) => {
    for (const [file, { seed, open }] of Object.entries(OVERLAYS)) {
      site.offline = false;
      await app.forgetApp();
      await app.open(seed, 340, 740);
      await app.visit();
      await app.evaluate(WORKER_READY);
      site.offline = true;
      await app.visit();
      await open(app);
      assert.ok(await came(app, file), `${file} came when it was shown`);
      assert.equal(await app.evaluate(SIDEWAYS), false, `${file}: nothing sideways`);
      assert.equal(await app.evaluate(`document.body.textContent.includes(${JSON.stringify(NOT_REACHED)})`), false, file);
    }
  });
});

// Weight run before 2.5.0: what comes after Sell is asked for right after the first screen (saleGroup.js).
test("no network after the first visit: what comes after Sell is here before a tap; Split payment and Sale recorded open", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  await withEdgeApp({ seeds: { shop: RICE_SHOP }, site }, async (app) => {
    await app.open("shop", 340, 740);
    await app.visit();
    await app.evaluate(WORKER_READY);
    site.offline = true;
    await app.visit();
    await waitFor(() => came(app, "saleGroup"), "the file, with nothing tapped");
    await startSale(app);
    await app.click("^Next · ");
    await app.click("^Split payment$");
    await app.click("^Next$");
    await has(app, "main [data-split-row]", "Split payment");
    assert.equal(await app.evaluate(SIDEWAYS), false, "Split payment: nothing sideways");
    await app.evaluate("history.back(), true");
    await app.click("^Cash$");
    await app.click("^Done$");
    await has(app, "[data-sale-strip]", "the sale is saved");
    await app.click("^Details$");
    await mainHas(app, "Sale recorded");
    assert.equal(await app.evaluate(SIDEWAYS), false, "Sale recorded: nothing sideways");
    assert.equal(await app.evaluate(`document.body.textContent.includes(${JSON.stringify(NOT_REACHED)})`), false);
  });
});

test("access lost and Your shops, when their file does not come: the known words over the whole screen, then Try again brings them", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  await withEdgeApp({ seeds: OVERLAY_SEEDS, site }, async (app) => {
    const start = async (seed, file) => {
      site.missing = () => false;
      await app.forgetApp();
      await app.open(seed, 340, 740);
      site.missing = (path) => path === "/sw.js" || basename(path).startsWith(`${file}-`);
      await app.visit();
    };
    const covered = async () => {
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-late-cover]")?.textContent.includes(${JSON.stringify(NOT_REACHED)})`), "the words");
      assert.ok(await app.evaluate(`[[10, 10], [innerWidth / 2, innerHeight / 2], [innerWidth / 2, innerHeight - 10]].every(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-late-cover]"))`), "nothing below can be tapped");
      assert.equal(await app.evaluate(SIDEWAYS), false, "nothing sideways");
    };
    const arrives = () => { site.missing = (path) => path === "/sw.js"; };

    // Your shops: Go back closes it, and the app is as it was.
    await start("twoShops", "ShopSwitcher");
    await openShops(app);
    await covered();
    await app.click("^Go back$");
    await waitFor(() => app.evaluate(`!document.querySelector("[data-late-cover]")`), "the app again");
    await openShops(app);
    await covered();
    arrives();
    await app.click("^Try again$");
    await has(app, "[data-shop-switcher]", "Your shops");

    // Access lost: no Go back, because there is nothing this person may go back to.
    await start("removed", "AccessLost");
    await covered();
    assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-late-cover] button")].map((button) => button.textContent)`), ["Try again"]);
    arrives();
    await app.click("^Try again$");
    await has(app, "[data-access-lost] [data-access-lost-try-again]", "You were removed");
  });
});

test("no network after the first visit: every group opens; a file that does not come says so and comes on Try again", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await theBuild());
  await withEdgeApp({ seeds: { shop: RICE_SHOP }, site }, async (app) => {
    await app.open("shop", 340, 740);
    await app.visit();
    await app.evaluate(WORKER_READY);
    site.offline = true;
    await app.visit();
    await startSale(app);
    assert.deepEqual(await app.evaluate(ASKED), [], "none ahead of time");
    const opened = [];
    for (const [group, open] of Object.entries(GROUPS)) {
      await open(app);
      opened.push(group);
      const { sideways, empty } = await app.evaluate(PAGE);
      assert.deepEqual([sideways, empty], [false, false], group);
      assert.ok((await app.evaluate(ASKED)).includes(group), `${group} came when its screen was opened`);
      await saleStillThere(app);
    }
    assert.deepEqual((await app.evaluate(ASKED)).sort(), [...opened].sort(), "each once");

    // No service worker yet, and one file does not come.
    site.offline = false;
    await app.forgetApp();
    const isPeople = (path) => basename(path).startsWith("peopleGroup-");
    site.missing = (path) => path === "/sw.js" || isPeople(path);
    site.requests.length = 0;
    await app.visit();
    await startSale(app);
    await app.tab("Owed");
    await mainHas(app, NOT_REACHED);
    const askedFor = site.requests.filter(isPeople).length;
    assert.ok(askedFor >= 1 && askedFor <= 2, `asked for, and once more at most, not again and again: ${askedFor}`);
    assert.deepEqual(await app.evaluate(PAGE), { sideways: false, bar: true, empty: false }, "the bar stays");
    await app.tab("Items");
    await mainHas(app, "Rice", "the other tabs work");
    await app.tab("Owed");
    await mainHas(app, NOT_REACHED);
    site.missing = (path) => path === "/sw.js";
    await app.click("^Try again$");
    await app.shows("Add debt$");
    await saleStillThere(app);
  });
});
