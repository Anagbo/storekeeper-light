import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import { LIBRARY, workerList } from "../scripts/check-weight.mjs";
import { buildApp, createSite, WORKER_READY } from "./helpers/builtApp.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { has, mainHas, RICE_SHOP, saleStillThere, startSale } from "./helpers/edgeSale.js";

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

// One build for the whole file.
let built = null;
const theBuild = () => (built ??= buildApp());

test("every script and style of the build is in the offline list of every phone; only the spreadsheet library waits", { timeout: 300_000 }, async () => {
  const files = await theBuild();
  const everyPhone = new Set(workerList(files.get("/sw.js").toString("utf8")).filter(({ onDemand }) => !onDemand).map(({ url }) => `/${url}`));
  const code = [...files.keys()].filter((path) => /^\/assets\/.+\.(js|css)$/.test(path));
  for (const chunk of ["peopleGroup", "CreditScreens", "settingsGroup", "creditGroup"]) assert.ok(code.some((path) => basename(path).startsWith(`${chunk}-`)), `${chunk} is a file of its own`);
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
