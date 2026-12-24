import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { buildApp, createSite, nextVersion, WORKER_READY } from "./helpers/builtApp.js";
import { openDownload } from "./helpers/downloadButton.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { readBook } from "./helpers/exportSample.js";

// The spreadsheet library in the production build, in real Edge: a salesperson's phone never downloads it; an owner's
// phone keeps it without running it, and exports with no network; without a kept copy the export says so, and the first
// one that works keeps it; after an update only the new copy is there.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const seed = (role) => `
  const shopId = await openFreshShop();
  await createProduct({ name: "Rice", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 1250, attemptId: "edge-kept" });
  await becomeRole(shopId, "${role}");`;

const isLibrary = (path) => /^exceljs/.test(basename(path));
const KEPT = `(async () => {
  const found = [];
  for (const name of await caches.keys()) for (const { url } of await (await caches.open(name)).keys()) if (url.includes("/exceljs")) found.push(name + " " + new URL(url).pathname);
  return found;
})()`;
const RUN = `performance.getEntriesByType("resource").filter(({ name }) => name.includes("/exceljs")).length`;

test("the library is kept only where a person may export, works offline, and leaves with its version", { skip, timeout: 300_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "export-kept-"));
  const files = await buildApp();
  const site = createSite(files);
  const library = [...files.keys()].find(isLibrary);
  const asked = () => site.requests.filter(isLibrary);
  try {
    await withEdgeApp({ seeds: { owner: seed("owner"), salesperson: seed("salesperson") }, site }, async (app) => {
      const toWhatSells = async () => {
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "the bottom bar");
        await app.tab("Money");
        await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "the More details row");
        await app.click("^What sells$");
        await openDownload(app);
        await app.shows("^ ?Excel$");
      };
      const exportTo = async (name) => {
        const path = join(folder, name);
        await app.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: path });
        await app.click("^Excel$");
        const file = await waitFor(() => existsSync(path) && readdirSync(path).find((one) => one.endsWith(".xlsx")), `${name}: the file`);
        return (await readBook(readFileSync(join(path, file)))).worksheets.map((sheet) => sheet.name);
      };

      // A salesperson: longer on the first screen than the owner's phone needs below.
      await app.open("salesperson", 340, 740);
      await app.visit();
      await app.evaluate(WORKER_READY);
      await waitFor(() => app.evaluate("performance.now() > 9000"), "9 seconds on Sell");
      await app.evaluate(`(window.dispatchEvent(new Event("online")), true)`);
      assert.deepEqual([asked(), await app.evaluate(KEPT)], [[], []], "a salesperson's phone");

      // An owner, on another phone: kept in the background, once, and not run.
      await app.forgetApp();
      await app.open("owner", 340, 740);
      await app.visit();
      assert.deepEqual(asked(), [], "not at the start");
      await waitFor(async () => (await app.evaluate(KEPT)).length > 0, "the kept library");
      assert.deepEqual(await app.evaluate(KEPT), [`storekeeper-export-file ${library}`]);
      assert.deepEqual([asked(), await app.evaluate(RUN)], [[library], 0], "fetched once, not run");
      site.offline = true;
      await app.visit();
      await toWhatSells();
      assert.ok((await exportTo("offline")).includes("Daily summary"), "exported with no network");

      // No kept copy and no network: the existing words. With the network the export works and keeps it.
      await app.evaluate(`caches.delete("storekeeper-export-file")`);
      await app.visit();
      await toWhatSells();
      await app.click("^Excel$");
      await waitFor(() => app.evaluate(`document.querySelector("[data-export-buttons]").innerText.includes("Could not load this. Try again.")`), "the failure words");
      site.offline = false;
      await app.visit();
      await toWhatSells();
      assert.ok((await exportTo("again")).includes("Daily summary"));
      assert.deepEqual(await app.evaluate(KEPT), [`storekeeper-export-file ${library}`], "kept from the first export");

      // A new version: when the app is opened again after it came, only its own library is there.
      site.files = nextVersion(files);
      const newLibrary = [...site.files.keys()].find(isLibrary);
      assert.notEqual(newLibrary, library);
      await app.visit();
      await waitFor(() => app.evaluate(`navigator.serviceWorker.getRegistration().then((registration) => !!registration?.waiting)`), "the new version, waiting");
      assert.deepEqual(await app.evaluate(KEPT), [`storekeeper-export-file ${library}`], "the open app keeps its own");
      await app.closeApp();
      await app.visit();
      await waitFor(async () => !(await app.evaluate(KEPT)).some((entry) => entry.endsWith(library)), "the old library to go");
      await waitFor(async () => (await app.evaluate(KEPT))[0]?.endsWith(newLibrary), "the new library");
      assert.deepEqual(await app.evaluate(KEPT), [`storekeeper-export-file ${newLibrary}`], "no old copy");
    });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
