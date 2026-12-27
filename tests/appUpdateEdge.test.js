import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp, createSite, nextVersion, WORKER_READY } from "./helpers/builtApp.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { has, mainHas, openBuild, RICE_SHOP, saleStillThere, startSale } from "./helpers/edgeSale.js";

// A new version while the app is open, in real Edge on the production build. The service worker of the new version waits
// until the app is closed (D9, src/sw.js), and until then the old one keeps every file of the open page: a screen that
// was not opened before still opens. A page with no service worker yet asks the web, where the old files are gone: the
// screen says so with Try again. In both the sale in progress is still there, and the next start is the new version.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SCRIPT = `new URL(document.querySelector('script[type="module"][src]').src).pathname`;
const entryOf = (files) => /<script type="module"[^>]* src="([^"]+)"/.exec(files.get("/index.html").toString("utf8"))[1];
const MY_MONEY = "[data-card=money-in]";

test("a new version comes while the app is open: its own files, or Try again; the sale stays", { skip, timeout: 300_000 }, async () => {
  const first = await buildApp();
  const second = nextVersion(first);
  assert.notEqual(entryOf(first), entryOf(second));
  const site = createSite(first);
  await withEdgeApp({ seeds: { shop: RICE_SHOP }, site }, async (app) => {
    // The usual phone: version 1 is on it.
    await app.open("shop", 340, 740);
    await app.visit();
    await app.evaluate(WORKER_READY);
    await startSale(app);
    await app.evaluate("window.__samePage = true");
    site.files = second;
    await app.evaluate("navigator.serviceWorker.getRegistration().then((registration) => registration.update()).then(() => true)");
    await waitFor(() => app.evaluate("navigator.serviceWorker.getRegistration().then((registration) => !!registration.waiting)"), "version 2, waiting");
    site.requests.length = 0;
    await app.tab("Money");
    await has(app, MY_MONEY, "My money, not opened before");
    await saleStillThere(app);
    assert.deepEqual([await app.evaluate("window.__samePage"), await app.evaluate(SCRIPT)], [true, entryOf(first)], "the same page, of version 1");
    assert.deepEqual(site.requests.filter((path) => first.has(path) && !second.has(path)), [], "no old file was asked of the web");

    // Closed and opened again: version 2, whole.
    await app.closeApp();
    await openBuild(app);
    await waitFor(async () => (await app.evaluate(SCRIPT)) === entryOf(second), "version 2");
    await app.tab("Money");
    await has(app, MY_MONEY, "My money of version 2");

    // A first visit whose service worker did not come yet, and the web has version 2 by now.
    await app.forgetApp();
    site.files = first;
    site.missing = (path) => path === "/sw.js";
    await app.open("shop", 340, 740);
    await app.visit();
    await startSale(app);
    site.files = second;
    await app.tab("Money");
    await mainHas(app, "Could not reach the server. Check your connection and try again.");
    await app.click("^Try again$");
    await mainHas(app, "Could not reach the server. Check your connection and try again.", "the same words after another try");
    await app.click("^Go back$");
    await saleStillThere(app);
    await openBuild(app);
    await app.tab("Money");
    await has(app, MY_MONEY, "My money after the app was opened again");
    assert.equal(await app.evaluate(SCRIPT), entryOf(second));
  });
});
