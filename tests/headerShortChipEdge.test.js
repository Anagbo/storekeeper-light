import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier, real Edge. A 20-character shop name next to the sync chip and the Menu icon at 340, 360, 400 and 411: whole
// beside every calm chip (the icon alone) at every width, and beside every chip from 400px. Below that the amber chips
// come first and the name may end in an ellipsis. "My shop", a long name and every other size: headerChipEdge.

const SHOP = "Nana Akua Groceries!";
const COMMON = `
  const shopId = await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  await saveShopName(${JSON.stringify(SHOP)});
`;
const CONNECTED = `await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });`;
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });`;

const SEEDS = {
  device: COMMON,
  // All fine: connected, signed in and nothing unsent (the seed's own writes are cleared).
  saved: `${COMMON}${CONNECTED}${SIGNED_IN}
  await db.outbox.clear();`,
  waiting: `${COMMON}${CONNECTED}${SIGNED_IN}
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  notSent: `${COMMON}${CONNECTED}
  await db.syncRejected.add({ recordId: "r1", table: "transactions", reason: "future_time", at: Date.now() });
  await db.syncRejected.add({ recordId: "r2", table: "transactions", reason: "non_integer_money", at: Date.now() });`,
  signIn: `${COMMON}${CONNECTED}`
};
const CALM = ["device", "saved"];

const MEASURE = `(() => {
  const header = document.querySelector("[data-pos-header]");
  const chip = header?.querySelector("[data-sync-chip]"), menu = header?.querySelector("[data-account-button]"), shop = header?.querySelector("[data-header-shop]");
  if (!chip || !menu) return null;
  return {
    kind: chip.dataset.syncChip, name: shop.textContent.trim(), whole: shop.scrollWidth <= shop.clientWidth, has: shop.clientWidth, needs: shop.scrollWidth,
    header: header.getBoundingClientRect().height, menu: menu.getBoundingClientRect().height, chip: chip.getBoundingClientRect().height,
    over: document.documentElement.scrollWidth > innerWidth
  };
})()`;

test("a 20-character shop name next to every chip at 340 to 411 (real Edge)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const state of Object.keys(SEEDS)) for (const width of [340, 360, 400, 411]) {
      const at = `${state} at ${width}px`;
      await app.open(state, width, 760);
      const m = await waitFor(async () => { const now = await app.evaluate(MEASURE); return now?.kind === state ? now : null; }, `${at}: the chip`, 30_000);
      assert.equal(m.name, SHOP, at);
      assert.equal(m.over, false, `${at}: no sideways scroll`);
      assert.ok(m.header <= 56, `${at}: the header is 56px or less`);
      assert.equal(m.menu, 48, `${at}: the Menu button is 48px tall`);
      assert.equal(m.chip, 48, `${at}: the chip is a 48px target`);
      if (CALM.includes(state) || width >= 400) assert.ok(m.whole, `${at}: the shop name is shown whole (${m.has}px of ${m.needs}px)`);
      else console.log(`${at}: the shop name has ${m.has}px of ${m.needs}px`);
    }
  });
});
