import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp, createSite, nextVersion, WORKER_READY } from "./helpers/builtApp.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { has, openBuild, RICE_SHOP, saleStillThere, startSale } from "./helpers/edgeSale.js";
import { entryOf, MESSAGE, SCRIPT, UPDATE, WAITING } from "./helpers/newVersionApp.js";

// rules_global.new_version_message in real Edge, with two production builds after each other: the message on Home, one tap,
// one reload, Home of the new version, and nothing lost. A sale in progress is in memory only, so while there is one the
// message does not show (owner, 30 Dec 2026).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const FRONT = `(window.dispatchEvent(new Event("focus")), true)`;
// What the phone holds: the records and the ones not sent yet, of every database that has them.
const STORED = `(async () => {
  const found = {};
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((resolve, reject) => { const open = indexedDB.open(name); open.onsuccess = () => resolve(open.result); open.onerror = reject; });
    for (const store of ["transactions", "outbox"]) {
      if (!db.objectStoreNames.contains(store)) continue;
      const rows = await new Promise((resolve) => { const ask = db.transaction(store).objectStore(store).getAll(); ask.onsuccess = () => resolve(ask.result); });
      found[store] = [...(found[store] ?? []), ...rows.map((row) => store === "outbox" ? JSON.stringify(row) : row.id)].sort();
    }
    db.close();
  }
  return found;
})()`;

test("a new version: the message on Home, one tap, one reload; a basket and an unsent sale stay", { skip, timeout: 300_000 }, async () => {
  const first = await buildApp();
  const second = nextVersion(first);
  const site = createSite(first);
  await withEdgeApp({ seeds: { shop: `${RICE_SHOP} await recordCashSale({ amountPesewas: 700, cashReceivedPesewas: 700 });` }, site }, async (app) => {
    const gone = async (what) => { await sleep(700); assert.equal(await app.evaluate(MESSAGE), false, what); };
    await app.open("shop", 412, 915);
    // Counts the starts of the app in this tab.
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { sessionStorage.setItem("test.starts", Number(sessionStorage.getItem("test.starts") ?? 0) + 1); } catch {}` });
    await openBuild(app);
    await app.evaluate(WORKER_READY);
    await app.tab("Home");
    await has(app, "[data-block=money-left]", "Home");
    await gone("the first load of a new phone: no message");

    site.files = second;
    await app.evaluate(UPDATE);
    await waitFor(() => app.evaluate(WAITING), "version 2, waiting");
    await waitFor(() => app.evaluate(MESSAGE), "the message on Home");

    // Sell: never. With something in the sale, also not on Home; the basket stays.
    await app.tab("Sell");
    await has(app, "[data-item-tile]", "Sell");
    await gone("Sell: no message");
    await app.tab("Home");
    await waitFor(() => app.evaluate(MESSAGE), "an empty Sell does not hold it back");
    await app.tab("Sell");
    await startSale(app);
    await app.tab("Home");
    await has(app, "[data-block=money-left]", "Home");
    await gone("a basket: no message");
    await saleStillThere(app);
    // Paid: the sale is saved and the message is back.
    await app.steps(["^Next · ", "^Cash$", "^Done$"]);
    await has(app, "[data-sale-strip]", "the sale is saved");
    await app.tab("Home");
    await waitFor(() => app.evaluate(MESSAGE), "the message after the sale");

    // Another window of the app: no message; closed again: the message.
    const opened = await app.send("Runtime.evaluate", { expression: `!!(window.__other = window.open("/", "_blank"))`, userGesture: true, returnByValue: true });
    assert.equal(opened.result.value, true, "the second window opened");
    await sleep(1500);
    await app.evaluate(FRONT);
    await gone("two windows: no message");
    await app.evaluate(`(window.__other.close(), true)`);
    await sleep(500);
    await app.evaluate(FRONT);
    await waitFor(() => app.evaluate(MESSAGE), "the message when one window is left");

    // The tap, twice: one reload, Home of version 2, every record still there.
    const before = await app.evaluate(STORED);
    assert.equal(before.transactions.length, 2);
    assert.ok(before.transactions.every((id) => before.outbox.some((key) => key.includes(id))), `both sales are not sent yet: ${JSON.stringify(before)}`);
    const starts = Number(await app.evaluate(`sessionStorage.getItem("test.starts")`));
    await app.evaluate(`(() => { const button = document.querySelector("[data-new-version] button"); button.click(); button.click(); return true; })()`);
    await waitFor(() => app.evaluate(`${SCRIPT} === ${JSON.stringify(entryOf(second))}`).catch(() => false), "version 2");
    await has(app, "[data-block=money-left]", "Home opens again");
    await gone("version 2 has no message");
    assert.equal(Number(await app.evaluate(`sessionStorage.getItem("test.starts")`)), starts + 1, "one reload");
    assert.deepEqual(await app.evaluate(STORED), before);
    // The mark is used up: the next start opens on Sell, as always.
    await openBuild(app);
    await has(app, "[data-item-tile]", "Sell after another start");
  });
});
