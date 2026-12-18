import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// C5 surface drift fixes D3 and D4 in real Edge at 360 and 1280: on wide, Show {Name} the record (73)
// and Not sent (79) sit in the white task column panel (640px at most) on the grey page. The phone has
// no panel.

const SEEDS = {
  record: `
  const shopId = await openFreshShop();
  await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 6000, dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });`,
  // A signed-in owner whose server never answers, with one refused sale (as notSentTryAgainEdge).
  refused: `
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  const { setApiUrl } = await import("./src/sync/auth.js");
  await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await setApiUrl("http://stub.invalid");
  window.fetch = () => new Promise(() => {});
  const sale = await recordCashSale({ amountPesewas: 4500, cashReceivedPesewas: 4500 });
  await db.outbox.clear();
  await db.syncRejected.add({ recordId: sale.id, table: "transactions", reason: "dev_forced_rejection", at: Date.now() });`
};

const MEASURE = (ready) => `(() => {
  if (!document.querySelector(${JSON.stringify(ready)})) return null;
  const area = document.querySelector("[data-page-area]");
  let painted = area;
  while (painted.parentElement && getComputedStyle(painted).backgroundColor === "rgba(0, 0, 0, 0)") painted = painted.parentElement;
  const panel = document.querySelector("[data-task-column]");
  const back = [...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Back to shop");
  const box = (el) => el ? el.getBoundingClientRect().width : null;
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    // visual_system point 16: the grey is painted once, on the shell (.pos-app); the page area is transparent over it.
    // The page's colour is the first background painted from the page area up.
    page: getComputedStyle(painted).backgroundColor,
    panel: panel ? { width: box(panel), background: getComputedStyle(panel).backgroundColor } : null,
    back: box(back)
  };
})()`;

const GREY = "rgb(241, 245, 249)";
const WHITE = "rgb(255, 255, 255)";

function checkPanel(m, width, at) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
  if (width < 768) {
    assert.equal(m.panel, null, `${at}: phone, no panel`);
    // visual_system point 16: the page behind every phone screen is the soft grey too; the phone has no panel on it.
    assert.equal(m.page, GREY, `${at}: phone, the page is the grey with no panel`);
    return;
  }
  assert.ok(m.panel, `${at}: a panel`);
  assert.ok(m.panel.width <= 640 + 0.5, `${at}: the panel is 640px at most (${m.panel.width})`);
  assert.equal(m.panel.background, WHITE, `${at}: a white panel`);
  assert.equal(m.page, GREY, `${at}: on the grey page`);
}

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("D3, 73 Show the record at 360 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[360, 780], [1280, 800]]) {
      await app.open("record", width, height);
      await app.click("^Owed");
      if (width < 768) await app.click("^Open Amoto’s details$");
      await app.click("^Show Amoto the record$");
      const m = await waitFor(() => app.evaluate(MEASURE("[data-record-notice]")), `${width}: 73 opens`, 30_000);
      checkPanel(m, width, `73 at ${width}`);
      if (width >= 768) assert.ok(m.back >= 160 && m.back <= 240 + 0.5, `73 at ${width}: Back to shop is 160 to 240px (${m.back})`);
    }
  });
});

test("73 Back to shop has its 3px border and rounded corners at 360 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[360, 780], [1280, 800]]) {
      await app.open("record", width, height);
      await app.click("^Owed");
      if (width < 768) await app.click("^Open Amoto’s details$");
      await app.click("^Show Amoto the record$");
      await waitFor(() => app.evaluate(MEASURE("[data-record-notice]")), `${width}: 73 opens`, 30_000);
      const back = (await app.measure()).controls.find((control) => control.text === "Back to shop");
      assert.match(back.border, /^solid 3px /, `73 at ${width}: a 3px border (${back.border})`);
      assert.ok(parseFloat(back.radius) > 0, `73 at ${width}: rounded corners (${back.radius})`);
    }
  });
});

test("D4, 79 Not sent at 360 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[360, 780], [1280, 800]]) {
      await app.open("refused", width, height);
      await app.click("^Not sent");
      const m = await waitFor(() => app.evaluate(MEASURE("[data-not-sent-card]")), `${width}: 79 opens`, 30_000);
      checkPanel(m, width, `79 at ${width}`);
    }
  });
});
