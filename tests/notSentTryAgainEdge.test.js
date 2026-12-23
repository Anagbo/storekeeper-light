import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// A2: Not sent (79) in real Edge at 360, 768 and 1280: a refused sale has Try again; pressed, it says
// Sending… (disabled) while the server does not answer. Both stay 48px or taller, inside the
// column (on wide the 640px panel) and the window, with no sideways scroll. On wide the button is 160 to
// 240px; on the phone it fills the card.

const SEEDS = {
  refused: `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  const { setApiUrl } = await import("./src/sync/auth.js");
  const shop = await startShops();
  await setPreference("posSetupCompleted", true);
  await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama" });
  await setApiUrl("http://stub.invalid");
  window.fetch = () => new Promise(() => {});
  const sale = await recordCashSale({ amountPesewas: 4500, cashReceivedPesewas: 4500 });
  await db.outbox.clear();
  await db.syncRejected.add({ recordId: sale.id, table: "transactions", reason: "dev_forced_rejection", at: Date.now() });`
};

const MEASURE = `(() => {
  const column = document.querySelector("[data-auth-column]");
  const button = document.querySelector("[data-not-sent-try-again]");
  if (!column || !button) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, h: r.height }; };
  const card = button.closest("[data-not-sent-card]");
  const style = getComputedStyle(card);
  const cardContent = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, column: box(column), cardContent, button: { ...box(button), text: button.textContent.trim(), disabled: button.disabled } };
})()`;

function check(m, at, text, disabled) {
  assert.equal(m.button.text, text, `${at}: the button says ${text}`);
  assert.equal(m.button.disabled, disabled, `${at}: disabled ${disabled}`);
  assert.ok(m.button.h >= 48 - 0.5, `${at}: 48px or taller (${m.button.h})`);
  assert.ok(m.button.l >= m.column.l - 0.5 && m.button.r <= m.column.r + 0.5, `${at}: inside the column`);
  // Wide (wide_v2 D): the column is the inside of the 640px panel.
  assert.ok(m.column.w <= (m.innerWidth < 768 ? 480 : 582) + 0.5, `${at}: the column fits the phone column or the panel (${m.column.w})`);
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
  if (m.innerWidth < 768) assert.ok(Math.abs(m.button.w - m.cardContent) <= 1, `${at}: fills the card (${m.button.w} of ${m.cardContent})`);
  else assert.ok(m.button.w >= 160 - 0.5 && m.button.w <= 240 + 0.5, `${at}: 160 to 240px (${m.button.w})`);
}

test("79 Try again at 360, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[360, 780], [768, 1024], [1280, 800]]) {
      await app.open("refused", width, height);
      await app.click("^Not sent");
      const before = await waitFor(() => app.evaluate(MEASURE), `${width}: 79 opens`, 30_000);
      check(before, `${width} before`, "Try again", false);
      await app.click("^Try again$");
      await sleep(200);
      const during = await waitFor(async () => { const m = await app.evaluate(MEASURE); return m?.button.text === "Sending…" ? m : null; }, `${width}: Sending…`, 10_000);
      check(during, `${width} sending`, "Sending…", true);
    }
  });
});
