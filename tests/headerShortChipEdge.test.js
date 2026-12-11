import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Header chips on narrow phones (decided 10 Dec 2026), real Edge. Below 400px (layout.js narrow) the grey
// chip reads "On this device" and the amber waiting chip "Waiting (N)"; the green, Not sent and Sign in
// chips keep their words. From 400px the full wording. At 340 and 360 the shop name "My shop" is shown
// whole next to every chip state, the chip is on one line with its words not cut, the Menu button is
// still 48px tall, and the accessible name keeps the full wording.

const COMMON = `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  const shop = await startShops();
  await setPreference("posSetupCompleted", true);
  await saveShopName("My shop");
`;
const CONNECTED = `await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });`;
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama" });`;

const SEEDS = {
  grey: COMMON,
  // Green "Saved ✓": connected, signed in and nothing unsent (the seed's own writes are cleared).
  green: `${COMMON}${CONNECTED}${SIGNED_IN}
  await db.outbox.clear();`,
  waiting: `${COMMON}${CONNECTED}${SIGNED_IN}
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 10 * 60000 });`,
  notSent: `${COMMON}${CONNECTED}
  await db.syncRejected.add({ recordId: "r1", table: "transactions", reason: "future_time", at: Date.now() });
  await db.syncRejected.add({ recordId: "r2", table: "transactions", reason: "non_integer_money", at: Date.now() });`,
  signIn: `${COMMON}${CONNECTED}`
};

// What each state shows: [narrow words, full words, accessible name].
const STATES = {
  grey: [/^On this device$/, /^Saved on this device$/, /^Online\. Saved on this phone\.$/],
  green: [/^Saved ✓$/, /^Saved ✓$/, /^Online\. Saved on this phone\.$/],
  waiting: [/^Waiting \(\d+\)$/, /^Waiting to sync \(\d+\)$/, /^Waiting to sync \(\d+\)$/],
  notSent: [/^Not sent \(2\)$/, /^Not sent \(2\)$/, /^Not sent \(2\)$/],
  signIn: [/^Sign in to sync$/, /^Sign in to sync$/, /^Sign in to sync$/]
};

// The header row: Menu, the shop name, then the status (the last element in the row).
const MEASURE = `(() => {
  const row = document.querySelector("header > div");
  if (!row) return null;
  const menu = row.querySelector("button[aria-haspopup=dialog]");
  const shop = row.querySelector("[data-header-shop]");
  const status = row.lastElementChild;
  if (!menu || !shop || !status || status === shop) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height }; };
  const spans = [...status.querySelectorAll("span")].filter((s) => s.textContent.trim());
  const textSpan = spans.at(-1) ?? status;
  const range = document.createRange();
  range.selectNodeContents(textSpan);
  const lines = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top));
  return {
    rowRight: row.getBoundingClientRect().right,
    menu: box(menu), shop: box(shop), status: box(status),
    shopWhole: shop.scrollWidth <= shop.clientWidth + 0.5,
    shopText: shop.textContent.trim(),
    words: status.textContent.replace(/\\s+/g, " ").trim(),
    name: status.getAttribute("aria-label") || status.textContent.trim(),
    oneLine: new Set(lines).size === 1,
    cut: spans.some((s) => s.scrollWidth > s.clientWidth + 0.5),
    kind: status.getAttribute("data-sync-chip") || (status.querySelector("[data-status-dot]")?.getAttribute("data-status-dot") ?? "")
  };
})()`;

test("header chips: short wording below 400px keeps the shop name whole at 340 and 360 (real Edge)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const width of [340, 360, 400, 411]) {
      for (const [state, [narrowWords, fullWords, name]] of Object.entries(STATES)) {
        const at = `${state} at ${width}px`;
        await app.open(state, width, 760);
        const words = width < 400 ? narrowWords : fullWords;
        const m = await waitFor(async () => {
          const value = await app.evaluate(MEASURE);
          return value && words.test(value.words) && name.test(value.name) ? value : null;
        }, `${at}: the ${state} chip`, 30_000);
        assert.equal(m.menu.h, 48, `${at}: Menu is still 48px tall`);
        assert.ok(m.oneLine, `${at}: the chip is on one line ("${m.words}")`);
        assert.equal(m.cut, false, `${at}: the chip words are not cut`);
        assert.ok(m.status.r <= m.rowRight + 0.5, `${at}: the chip stays inside the header (${m.status.r} > ${m.rowRight})`);
        assert.ok(m.shop.r <= m.status.l + 0.5, `${at}: the shop name and the chip do not overlap`);
        // From 400px the Menu button is 12px padded and 10px clear of the shop name; below it stays tight.
        if (width >= 400) assert.ok(m.shop.l - m.menu.r >= 9.5, `${at}: gap Menu to shop name is about 10px (${m.shop.l - m.menu.r})`);
        else assert.ok(m.shop.l - m.menu.r < 6, `${at}: gap stays tight below 400px`);
        if (width < 400) {
          assert.equal(m.shopText, "My shop", at);
          assert.ok(m.shopWhole, `${at}: "My shop" is shown whole (${m.shop.r - m.shop.l}px)`);
        }
      }
    }
  });
});
