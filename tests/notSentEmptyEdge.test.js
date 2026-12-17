import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 79, the empty list in real Edge at 360, 768 and 1280: the confirmation, Go to Home 48px or
// taller, no sideways scroll, and the Not sent chip gone. The list is emptied with Got it (no server
// needed): nothing was sent, so "Nothing is waiting" with no tick, and the screen stays. On wide, Got it
// and Go to Home are 160 to 240px; on the phone Go to Home fills the column. Go to Home goes to the app's start,
// Sell since the V2-1 shell.

const SEEDS = {
  conflict: `
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });`
};

const MEASURE = `(() => {
  const status = document.querySelector("[data-not-sent-empty]");
  const column = document.querySelector("[data-auth-column]");
  const button = [...column.querySelectorAll("button")].find((b) => b.textContent.trim() === "Go to Home");
  const box = button.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    text: status.textContent.trim(), role: status.getAttribute("role"),
    tick: !!status.querySelector("[data-not-sent-tick]"),
    intro: !!column.querySelector("[data-auth-intro]"),
    chip: !!document.querySelector("[data-sync-chip=notSent]") || /Not sent \\(/.test(document.body.textContent),
    button: { height: box.height, width: box.width, left: box.left, right: box.right },
    column: column.getBoundingClientRect().width
  };
})()`;

const GOT_IT = `(() => {
  const button = [...document.querySelectorAll("[data-not-sent-card] button")].find((b) => b.textContent.trim() === "Got it");
  if (!button) return null;
  const box = button.getBoundingClientRect();
  return { width: box.width, height: box.height };
})()`;

const isWideButton = (width) => width >= 160 - 0.5 && width <= 240 + 0.5;

test("79: the empty list at 360, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [768, 1024], [1280, 800]]) {
      await app.open("conflict", width, height);
      await app.click("^Not sent \\(1\\)$");
      const gotIt = await waitFor(() => app.evaluate(GOT_IT), `${width}: Got it`);
      assert.ok(gotIt.height >= 48 - 0.5, `${width}: Got it is ${gotIt.height}px tall`);
      if (width >= 768) assert.ok(isWideButton(gotIt.width), `${width}: Got it is 160 to 240px (${gotIt.width})`);
      await app.click("^Got it$");
      await app.shows("Go to Home");
      const m = await waitFor(() => app.evaluate(MEASURE), `${width}: the confirmation`);
      assert.equal(m.text, "Nothing is waiting on this phone.", `${width}`);
      assert.equal(m.role, "status");
      assert.equal(m.tick, false, `${width}: nothing was sent, no tick`);
      assert.equal(m.intro, false, `${width}: no intro tile`);
      await waitFor(async () => !(await app.evaluate(MEASURE)).chip, `${width}: the chip goes`);
      assert.ok(m.button.height >= 48 - 0.5, `${width}: Go to Home is ${m.button.height}px tall`);
      if (width < 768) assert.ok(Math.abs(m.button.width - m.column) <= 0.5, `${width}: full width of the column`);
      else assert.ok(isWideButton(m.button.width), `${width}: Go to Home is 160 to 240px (${m.button.width})`);
      assert.ok(m.button.left >= -0.5 && m.button.right <= m.innerWidth + 0.5, `${width}: inside the window`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${width}: no sideways scroll`);
      // Go to Home takes the app to its start (layout_v2 point 2: the start is Sell, no longer Home). Sell is known by
      // its Items | Amount segment, as the edgeApp toSell helper knows it.
      await app.click("^Go to Home$");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll('[role="radio"][aria-label="Sell by amount"]')].some((b) => b.offsetParent)`), `${width}: the start (Sell)`);
    }
  });
});
