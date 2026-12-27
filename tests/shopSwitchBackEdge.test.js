import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. rules_global.device_back_key point 10, real Edge through the app's own start: switching the shop restarts
// the Sell screen, and the history move of the screen that is going away never takes the app off its page. A real go()
// lands when it likes (the fault showed in 1 run of 3), so half the switches hold it back until the new shop is up.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const HELD_MS = 600;

// Kejetia has an item (Sell opens on Items), Adum has none (on the keypad).
const seeds = {
  twoShops: `const shopId = await openFreshShop();
    await createProduct({ name: "Rice", pricePesewas: 500 });
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
    await shops.openShop(other.id);
    await setPreference("posSetupCompleted", true);
    await shops.openShop(shopId);`
};

const WATCH = `
  window.__samePage = true;
  window.__goDelay = 0;
  const go = history.go.bind(history);
  history.go = (steps) => { if (window.__goDelay) setTimeout(() => go(steps), window.__goDelay); else go(steps); };
`;

const SHOPS = {
  "Adum shop": `!!document.querySelector("[data-amount-keypad]") && !document.querySelector('[data-item-tile="Rice"]')`,
  "Kejetia shop": `!!document.querySelector('[data-item-tile="Rice"]')`
};

for (const [width, height] of [[360, 740], [1280, 800]]) {
  test(`${width}px: five shop switches in a row never take the app off its page`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds, env: ENV, startUp: true, eachLoad: WATCH }, async (app) => {
      const wide = width >= 768;
      const is = (expression, what) => waitFor(() => app.evaluate(expression).catch(() => false), `${width}px: ${what}`);
      const press = (selector) => is(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.getClientRects().length && !b.disabled && !b.closest("[inert]")); if (!el) return false; el.click(); return true; })()`, selector);
      const report = [];
      for (const delay of [0, HELD_MS]) {
        await app.open("twoShops", width, height);
        await is(SHOPS["Kejetia shop"], "the start");
        const start = await app.evaluate(`({ href: location.href, length: history.length })`);
        for (const [turn, name] of ["Adum shop", "Kejetia shop", "Adum shop", "Kejetia shop", "Adum shop"].entries()) {
          const at = `${width}px, go held ${delay} ms, switch ${turn + 1} to ${name}`;
          if (!wide) await app.openMenu();
          await press(wide ? "[data-side-shop-block]" : 'button[data-account-row="shop"]');
          await sleep(200);
          await app.evaluate(`(window.__goDelay = ${delay}, true)`);
          await app.click(`^${name}`);
          await is(SHOPS[name], at);
          // Any move still on its way has landed, and any it could start has run.
          await sleep(delay * 2 + 400);
          await app.evaluate(`(window.__goDelay = 0, true)`).catch(() => false);
          const now = await app.evaluate(`({ href: location.href, length: history.length, depth: history.state?.posDepth ?? 0, same: window.__samePage === true })`);
          report.push(`${at}: length ${now.length}, depth ${now.depth}, ${now.href}`);
          assert.equal(now.href, start.href, `${at}: the app is still on its page`);
          assert.ok(now.same, `${at}: the page was never left or loaded again`);
          // The menu and Your shops add at most one entry each above the start.
          assert.ok(now.length >= start.length && now.length <= start.length + 2, `${at}: history length ${now.length}, ${start.length} at the start`);
          assert.equal(now.depth, 0, `${at}: at the app's start entry`);
        }
      }
      console.log(report.join("\n"));
    });
  });
}
