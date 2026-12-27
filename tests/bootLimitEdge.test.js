import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The real start (App.jsx) with a shop database that never answers its open: the loading line ends in words and
// Try again. The 15 second limit is made short in the page.

const EACH_LOAD = `
  if (sessionStorage.getItem("stuck")) {
    const realTimeout = window.setTimeout.bind(window);
    window.setTimeout = (run, ms, ...rest) => realTimeout(run, ms === 15000 ? 500 : ms, ...rest);
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, ...rest) {
      return name.startsWith("storekeeper-shop-") ? new EventTarget() : open.call(this, name, ...rest);
    };
  }
`;

const mainText = `(document.querySelector("main")?.innerText ?? "").replace(/\\s+/g, " ").trim()`;

test("a shop database that never opens: Loading your shop ends, and Try again starts the app", { skip: !browser, timeout: 120_000 }, async () => {
  await withEdgeApp({ startUp: true, eachLoad: EACH_LOAD, seeds: { shop: `await openFreshShop();` } }, async (app) => {
    await app.open("shop", 340, 700);
    await app.shows("^Sell");
    await app.evaluate(`sessionStorage.setItem("stuck", "1"), true`);
    await app.reload();
    assert.match(await app.evaluate(mainText), /Loading your shop…/);
    await waitFor(() => app.evaluate(`${mainText}.includes("We couldn’t open your shop on this phone.")`), "the words that end the loading line", 8_000);
    assert.match(await app.evaluate(mainText), /Close other StoreKeeper tabs, then try again\. Try again$/);
    const page = await app.evaluate(`(() => ({
      width: document.documentElement.scrollWidth,
      smallest: Math.min(...[...document.querySelectorAll("main p, main button, main h1")].map((el) => parseFloat(getComputedStyle(el).fontSize))),
      button: document.querySelector("main button").getBoundingClientRect().height
    }))()`);
    assert.ok(page.width <= 340, `nothing overflows: ${page.width}`);
    assert.ok(page.smallest >= 17, `text: ${page.smallest}px`);
    assert.ok(page.button >= 48, `the button: ${page.button}px`);
    await app.evaluate(`sessionStorage.removeItem("stuck"), true`);
    await app.click("^Try again$");
    await app.shows("^Sell");
  });
});
