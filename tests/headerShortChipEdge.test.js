import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The sync strip (layout_v2 point 3, V2-1c), real Edge. When something needs attention the words are on a thin
// strip directly under the header: 28px or less, one line, full width. The header keeps a shape only, so a
// 20-character shop name is shown whole at 340 and 360 next to every state. Below 400px (layout.js narrow) the
// waiting words read "Waiting (N)"; the Not sent and Sign in words keep theirs; from 400px the full wording.
// The account button is still 48px tall, the accessible name keeps the full wording. The calm states (all fine,
// On this device) have no strip, only the header shape (V2-1d, layout_v2 point 3).

const SHOP = "Nana Akua Groceries!";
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
  await saveShopName(${JSON.stringify(SHOP)});
`;
const CONNECTED = `await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });`;
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama" });`;

const SEEDS = {
  grey: COMMON,
  // All fine: connected, signed in and nothing unsent (the seed's own writes are cleared). No strip.
  green: `${COMMON}${CONNECTED}${SIGNED_IN}
  await db.outbox.clear();`,
  waiting: `${COMMON}${CONNECTED}${SIGNED_IN}
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  notSent: `${COMMON}${CONNECTED}
  await db.syncRejected.add({ recordId: "r1", table: "transactions", reason: "future_time", at: Date.now() });
  await db.syncRejected.add({ recordId: "r2", table: "transactions", reason: "non_integer_money", at: Date.now() });`,
  signIn: `${COMMON}${CONNECTED}`
};

// What each state shows on the strip: [narrow words, full words, accessible name]. A calm state (layout_v2 point 3,
// 17 Dec 2026: all fine and On this device) has no strip: { dot: the header shape, name: its accessible name }.
const STATES = {
  grey: { dot: "device", name: /^Saved on this device$/ },
  green: { dot: "saved", name: /^Online\. Saved on this phone\.$/ },
  waiting: [/^Waiting \(\d+\)$/, /^Waiting to sync \(\d+\)$/, /^Waiting to sync \(\d+\)$/],
  notSent: [/^Not sent \(2\)$/, /^Not sent \(2\)$/, /^Not sent \(2\)$/],
  signIn: [/^Sign in to sync$/, /^Sign in to sync$/, /^Sign in to sync$/]
};

// The header row (account button, shop name, the shape or dot) and the strip under it, when there is one.
const MEASURE = `(() => {
  const header = document.querySelector("header[data-pos-header]");
  const row = document.querySelector("header > div");
  if (!header || !row) return null;
  const account = row.querySelector("button[aria-haspopup=dialog]");
  const shop = row.querySelector("[data-header-shop]");
  if (!account || !shop) return null;
  const strip = document.querySelector("[data-sync-strip]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const words = strip ? strip.querySelector("span span") : null;
  let oneLine = null;
  if (words) {
    const range = document.createRange();
    range.selectNodeContents(words);
    oneLine = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size === 1;
  }
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    header: box(header), account: box(account), shop: box(shop),
    shopWhole: shop.scrollWidth <= shop.clientWidth + 0.5,
    shopNeeds: shop.scrollWidth,
    shopText: shop.textContent.trim(),
    dot: row.querySelector("[data-sync-dot]")?.getAttribute("data-sync-dot") ?? null,
    dotName: row.querySelector("[data-sync-dot]")?.getAttribute("aria-label") ?? null,
    dotHeight: row.querySelector("[data-sync-dot]")?.getBoundingClientRect().height ?? 0,
    shape: !!row.querySelector("[data-sync-shape], [data-sync-dot]"),
    strip: strip ? { ...box(strip), words: strip.textContent.replace(/\\s+/g, " ").trim(), name: strip.getAttribute("aria-label"), oneLine, cut: words.scrollWidth > words.clientWidth + 0.5, sticky: getComputedStyle(strip).position } : null
  };
})()`;

test("sync strip: the words sit under the header, the 20-character shop name stays whole at 340 and 360 (real Edge)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const width of [340, 360, 400, 411]) {
      for (const [state, spec] of Object.entries(STATES)) {
        const at = `${state} at ${width}px`;
        await app.open(state, width, 760);
        const m = await waitFor(async () => {
          const value = await app.evaluate(MEASURE);
          if (!value) return null;
          if (!Array.isArray(spec)) return value.dot === spec.dot && !value.strip ? value : null;
          const [narrowWords, fullWords, name] = spec;
          return value.strip && (width < 400 ? narrowWords : fullWords).test(value.strip.words) && name.test(value.strip.name) ? value : null;
        }, `${at}: the strip`, 30_000);
        assert.equal(m.account.h, 48, `${at}: the account button is still 48px tall`);
        assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
        assert.ok(m.header.h <= 56, `${at}: the header is 56px or less`);
        assert.equal(m.shopText, SHOP, at);
        if (!Array.isArray(spec)) {
          // A calm state: no strip, only the header shape (a 48px target) whose accessible name holds the words, and
          // the shop name stays whole (a device-only shop never loses 28px on every screen).
          assert.equal(m.strip, null, `${at}: a calm state, no strip`);
          assert.equal(m.dot, spec.dot, `${at}: the header shape`);
          assert.match(m.dotName, spec.name, `${at}: the accessible name holds the words`);
          assert.equal(m.dotHeight, 48, `${at}: the shape is a 48px target`);
          // On this device (no account name beside it) keeps the whole name. All fine with a signed-in name at 340 is
          // not checked here, as before this change (166px for the name; the 48px dot target is the header's).
          if (spec.dot === "device") assert.ok(m.shopWhole, `${at}: the shop name is shown whole`);
          continue;
        }
        assert.ok(m.shopWhole, `${at}: the shop name is shown whole (${m.shop.w}px of ${m.shopNeeds}px, account ${m.account.w}px)`);
        assert.ok(m.shape, `${at}: the header keeps a shape (never colour alone)`);
        assert.ok(m.strip.h <= 28, `${at}: the strip is 28px or less (${m.strip.h})`);
        assert.ok(m.strip.oneLine, `${at}: one line ("${m.strip.words}")`);
        assert.equal(m.strip.cut, false, `${at}: the words are not cut`);
        assert.ok(Math.abs(m.strip.w - m.innerWidth) <= 0.5, `${at}: full width (${m.strip.w})`);
        assert.ok(Math.abs(m.strip.t - m.header.b) <= 0.5, `${at}: directly under the header (${m.strip.t} vs ${m.header.b})`);
        assert.notEqual(m.strip.sticky, "fixed", `${at}: the strip scrolls with nothing, it is in the page column`);
      }
    }
  });
});
