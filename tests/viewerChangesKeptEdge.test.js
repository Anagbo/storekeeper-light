import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor } from "./helpers/edgeApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, SIZES, sizeName } from "./helpers/roleWalk.js";
import { openChanges } from "./helpers/viewerChangesWalk.js";
import { SHOP_NAMES } from "./helpers/viewerServer.js";
import { picture, withViewerApp } from "./helpers/viewerShopsApp.js";

// Undone and changed, opened again and after another shop was chosen, while the phone is still reading: the last list
// stays, and Loading… is only there the very first time. The rule: changesKept.test.js. The read is held by a transaction
// of the test on the stock records of every shop. Pictures: $env:VIEWER_PICTURES = "<folder>".
const CASES = { kept: { shops: 2, empty: true, changeRows: 6 } };

const HOLD = `(async () => {
  window.__hold = true;
  const names = (await indexedDB.databases()).map(({ name }) => name).filter((name) => name.startsWith("storekeeper-shop-"));
  await Promise.all(names.map((name) => new Promise((done) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("stockEvents", "readwrite");
      const again = () => { if (window.__hold) transaction.objectStore("stockEvents").count().onsuccess = again; };
      transaction.oncomplete = () => database.close();
      transaction.objectStore("stockEvents").count().onsuccess = () => { done(); again(); };
    };
  })));
  return names.length;
})()`;
const release = (app) => app.evaluate(`window.__hold = false`);

// Everything the page shows from now on: "loading", "none" or how many rows, each change once.
const WATCH = `(() => {
  window.__seen = [];
  const look = () => {
    if (!document.querySelector("#viewer-changes-title")) return;
    const list = document.querySelector("main [data-changes]");
    const now = [...document.querySelectorAll("main [role=status]")].some((el) => /Loading/.test(el.textContent)) ? "loading" : !list ? "nothing" : list.dataset.changes === "none" ? "none" : "rows";
    if (window.__seen.at(-1) !== now) window.__seen.push(now);
  };
  window.__watch?.disconnect();
  window.__watch = new MutationObserver(look);
  window.__watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  look();
})()`;
const PAGE = `(() => {
  const list = document.querySelector("main [data-changes]");
  return {
    title: !!document.querySelector("#viewer-changes-title"),
    busy: !!document.querySelector("main section[aria-busy=true]"),
    rows: [...document.querySelectorAll("[data-change-row]")].map((row) => row.textContent),
    form: list?.dataset.changes ?? null, seen: window.__seen, text: document.querySelector("main").textContent
  };
})()`;
// An amount is dots until the phone has read whether amounts are hidden (viewerChoice.jsx).
const rowsOn = (app, busy, what) => waitFor(async () => {
  const page = await app.evaluate(PAGE);
  return page.title && page.rows.length && page.busy === busy && !page.text.includes("••••") ? page : null;
}, what);
const open = (app) => waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-viewer-changes]"); if (!row) return false; row.click(); return true; })()`), "the row on Home");
const choose = async (app, wanted) => {
  await app.evaluate(`document.querySelector("main [data-shop-dropdown]").click()`);
  await waitFor(() => app.evaluate(`(() => { const option = [...document.querySelectorAll("[role=option]")].find((el) => el.textContent.trim() === ${JSON.stringify(wanted)}); if (!option) return false; option.click(); return true; })()`), `the option ${wanted}`);
};

test("Undone and changed keeps its last list until the new one is read, at every size", { skip: !browser, timeout: 600_000 }, async () => {
  await withViewerApp(CASES, async (app) => {
    for (const size of SIZES) {
      const where = sizeName(size);
      const file = (step) => `changes-kept-${step}-${where.replace(" ", "-")}`;
      await openWalk(app, "kept", size);
      await openChanges(app);

      // Opened again.
      const before = (await app.evaluate(PAGE)).rows;
      assert.equal(before.length, 8, where);
      await app.click("^Back$");
      await waitFor(async () => !(await app.evaluate(PAGE)).title, `Home on ${where}`);
      await app.evaluate(WATCH);
      assert.ok(await app.evaluate(HOLD) >= 2, "the shops of the phone");
      await open(app);
      const held = await rowsOn(app, true, `the last list while it is read, on ${where}`);
      assert.deepEqual(held.rows, before, where);
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
      await picture(app, file("1-opened-again"));
      await release(app);
      const fresh = await rowsOn(app, false, `the new list on ${where}`);
      assert.deepEqual(fresh.rows, before, where);
      assert.deepEqual(fresh.seen, ["rows"], `${where}: never Loading…, never empty`);

      // Another shop.
      await app.evaluate(WATCH);
      await choose(app, SHOP_NAMES[1]);
      const other = await waitFor(async () => {
        const page = await app.evaluate(PAGE);
        return page.title && !page.busy && page.rows.length === 6 && page.rows.every((row) => row.includes(SHOP_NAMES[1])) ? page : null;
      }, `the list of the other shop on ${where}`);
      assert.ok(!other.seen.includes("loading") && !other.seen.includes("none"), `${where}: ${other.seen}`);
      await picture(app, file("2-other-shop"));
    }

    // The very first time on this phone: Loading….
    await openWalk(app, "kept", SIZES[0]);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-viewer-changes]")`), "Home");
    await app.evaluate(HOLD);
    await open(app);
    await waitFor(async () => /Loading…/.test((await app.evaluate(PAGE)).text), "Loading… the first time");
    await release(app);
    await rowsOn(app, false, "the first list");
  });
});
