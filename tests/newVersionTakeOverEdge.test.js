import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp, createSite, nextVersion, WORKER_READY } from "./helpers/builtApp.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { openBuild, RICE_SHOP, saleStillThere, startSale } from "./helpers/edgeSale.js";
import { MESSAGE, UPDATE, WAITING } from "./helpers/newVersionApp.js";

// rules_global.new_version_message in real Edge: nothing reloads the app without the tap on Update now.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("a take-over that comes without the tap reloads nothing", { skip, timeout: 300_000 }, async () => {
  const first = await buildApp();
  const site = createSite(first);
  await withEdgeApp({ seeds: { shop: RICE_SHOP }, site }, async (app) => {
    await app.open("shop", 412, 915);
    await openBuild(app);
    await app.evaluate(WORKER_READY);
    await startSale(app);
    await app.evaluate("window.__samePage = true");
    site.files = nextVersion(first);
    await app.evaluate(UPDATE);
    await waitFor(() => app.evaluate(WAITING), "version 2, waiting");
    await app.evaluate(`navigator.serviceWorker.getRegistration().then((registration) => new Promise((resolve) => {
      navigator.serviceWorker.addEventListener("controllerchange", () => resolve(true), { once: true });
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
    }))`);
    await sleep(1500);
    assert.equal(await app.evaluate("window.__samePage"), true, "the same page");
    await saleStillThere(app);
    await app.tab("Home");
    await sleep(700);
    assert.equal(await app.evaluate(MESSAGE), false);
  });
});
