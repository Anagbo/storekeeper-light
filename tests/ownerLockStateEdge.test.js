import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.owner_lock points 1 and 2 in a real browser at 340px, through the app's own start (App.jsx):
// the lock, turned on through the API (no screen can do it yet), is still on after the page is loaded again;
// the owner screens are closed and Sell works. Unlocked and loaded again, they are open.
const PIN = "4821";
const WAIT_MS = 10_000;
const seeds = {
  owner: `
    const shopId = await openFreshShop();
    await createProduct({ name: "Rice", pricePesewas: 500 });
    await recordCashSale({ amountPesewas: 700 });
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    const { loadAuth } = await import("./src/sync/auth.js");
    await loadAuth();
  `
};
// The test hook: the API on window, on every load.
const eachLoad = `window.__ownerLock = await import("./src/sync/ownerLock.js"); window.__sales = () => db.transactions.count();`;

const TABS = `[...document.querySelectorAll("[data-tab-bar] button")].filter((b) => b.offsetParent).map((b) => b.getAttribute("data-tab"))`;
const TEXT = `document.querySelector("main").innerText`;
const OPEN_TABS = ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"];
const LOCKED_TABS = ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"];

test("340px: the lock survives a reload: owner screens closed, Sell works; unlocked and reloaded, they open", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true, eachLoad }, async (app) => {
    const tabs = (wanted, when) => waitFor(async () => JSON.stringify(await app.evaluate(TABS)) === JSON.stringify(wanted), `${when}: the tabs ${wanted}`, WAIT_MS);
    const shows = (pattern, when) => waitFor(async () => pattern.test(await app.evaluate(TEXT)), `${when}: ${pattern}`, WAIT_MS);
    const fits = async (when) => assert.ok(await app.evaluate("document.documentElement.scrollWidth") <= 340, `${when}: nothing wider than the screen`);
    const reload = async () => {
      await app.evaluate("window.__beforeReload = true");
      await app.reload();
      assert.equal(await app.evaluate("window.__beforeReload ?? false"), false, "the page really reloaded");
    };

    await app.open("owner", 340, 740);
    await tabs(OPEN_TABS, "unlocked");
    await app.tab("Money");
    await shows(/My money/, "My money");
    await app.evaluate(`window.__ownerLock.setLockPin("${PIN}").then(() => true)`);
    await tabs(LOCKED_TABS, "locked while My money is open");
    await app.sellByAmount();

    await reload();
    assert.equal(await app.evaluate("window.__ownerLock.isLocked()"), true);
    await tabs(LOCKED_TABS, "locked, after a reload");
    await fits("Sell");
    await app.sellByAmount();
    const before = await app.evaluate("window.__sales()");
    await app.steps(["^8$", "^Done$"]);
    await waitFor(async () => (await app.evaluate("window.__sales()")) === before + 1, "the sale made while locked", WAIT_MS);
    await app.toHome();
    await shows(/Total owed|Money in/, "Home");
    assert.doesNotMatch(await app.evaluate(TEXT), /Money left today|My money/);
    await fits("Home");
    await app.tab("Items");
    await shows(/You can look at items here/, "Items, view only");
    assert.doesNotMatch(await app.evaluate(TEXT), /New item|Count stock/);
    // The account sheet has Settings, not More details.
    await app.openMenu();
    await app.shows("^ ?Settings");
    assert.equal(await app.evaluate(`[...document.querySelectorAll("button")].some((b) => /More details/.test(b.textContent))`), false);

    assert.deepEqual(await app.evaluate(`window.__ownerLock.unlock("0000")`), { status: "wrong" });
    assert.deepEqual(await app.evaluate(`window.__ownerLock.unlock("${PIN}")`), { status: "ok" });
    await reload();
    assert.equal(await app.evaluate("window.__ownerLock.isLocked()"), false);
    await tabs(OPEN_TABS, "unlocked, after a reload");
    await app.tab("Money");
    await shows(/My money/, "My money again");
  });
});
