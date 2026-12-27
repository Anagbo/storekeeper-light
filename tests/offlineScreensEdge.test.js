import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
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

test("no network after the first visit: every group opens; a file that does not come says so and comes on Try again", { skip, timeout: 300_000 }, async () => {
  const site = createSite(await buildApp());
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
