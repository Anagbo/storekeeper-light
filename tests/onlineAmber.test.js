import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { posText as t } from "../src/pos/i18n.js";
import { serverUnreachable } from "../src/pos/useServerUnreachable.js";
import { ApiError } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The sidebar and header status has three honest states: Offline (browser offline), Online (green), and
// "Can’t reach the server" (amber) when the browser is online but the last sync got no answer. A label
// only; it clears with the next successful sync.

const SHOP = "0193a8c0-0000-7000-8000-0000000000b1";
const NAME = "online-amber-device";

test("the sentence is one i18n key, with the curly apostrophe", () => {
  assert.equal(t("status.serverUnreachable"), "Can’t reach the server");
});

test("three states: browser offline, online and reachable, online and the server did not answer", () => {
  const noAnswer = { failures: 2, noAnswer: true };
  assert.equal(serverUnreachable(false, noAnswer), false, "browser offline stays the Offline state");
  assert.equal(serverUnreachable(true, {}), false, "online and reachable stays green");
  assert.equal(serverUnreachable(true, { failures: 0, noAnswer: false }), false);
  assert.equal(serverUnreachable(true, noAnswer), true, "online and no answer: amber");
  assert.equal(serverUnreachable(true, { failures: 1, noAnswer: false }), false, "a 4xx or 5xx answer is not unreachable");
});

let database;
beforeEach(async () => {
  await Dexie.delete(NAME);
  database = createShopDatabase(SHOP, { name: NAME });
  database.deviceId = "device-amber";
  setCurrentShopDatabase(database);
});
afterEach(async () => {
  setCurrentShopDatabase(null);
  await Dexie.delete(NAME);
});

test("the engine marks a run that got no answer, and the next successful run clears it back to green", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  let mode = "none";
  const send = async (body) => {
    if (mode === "none") throw new TypeError("Failed to fetch");
    if (mode === "answer") throw new ApiError(503, "unavailable");
    return server.send(body);
  };
  await recordCashSale({ amountPesewas: 1200 });
  const engine = createSyncEngine({
    shopId: SHOP,
    database,
    transport: { send, fetchPage: server.fetchPage },
    isSignedIn: () => true,
    isOnline: () => true,
    prepare: async () => {},
    random: () => 1,
    timers: { setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {} }
  });
  await engine.run();
  assert.equal(serverUnreachable(true, engine.getStatus()), true, "no answer: amber");
  mode = "answer";
  await engine.run();
  assert.equal(serverUnreachable(true, engine.getStatus()), false, "a 503 answer is not “can’t reach”");
  mode = "none";
  await engine.run();
  assert.equal(serverUnreachable(true, engine.getStatus()), true);
  mode = "ok";
  await engine.run();
  assert.equal(serverUnreachable(true, engine.getStatus()), false, "back to green after a successful sync");
  assert.equal(serverUnreachable(false, engine.getStatus()), false);
});

// ---- Real browser: the API origin is blocked (a closed port), not DevTools Offline ----

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const seeds = {
  down: `
  const shopId = await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Accra Shop");
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await auth.setApiUrl("http://127.0.0.1:9");
  await appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86400000, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456" });
  await becomeRole(shopId, "owner");
  await auth.loadAuth();
  window.__count = () => db.transactions.count();
  window.__recordSale =() => recordCashSale({ amountPesewas: 1500 });`
};

const status = `(() => {
  // layout_v2 point 3: the words are on the strip under the header; the header keeps the amber triangle.
  const el = [...document.querySelectorAll("[data-sync-strip=unreachable], [data-server-unreachable]")].find((node) => node.offsetParent);
  if (!el) return null;
  const dot = document.querySelector("[data-status-dot=unreachable]");
  const box = dot.getBoundingClientRect();
  return { text: el.textContent.trim(), color: getComputedStyle(dot).color, w: box.width, h: box.height, strip: el.getBoundingClientRect().height };
})()`;

test("in the browser at 360 and 1280px: server unreachable shows the amber label and a sale still saves", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (page) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await page.open("down", width, height);
      await waitFor(() => page.evaluate(`Boolean(${status})`), `${width}: the amber status`);
      const look = await page.evaluate(status);
      assert.match(look.text, /Can’t reach the server/);
      assert.equal(look.color, "rgb(245, 158, 11)");
      assert.equal(look.w, 16);
      assert.equal(look.h, 16);
      if (width < 768) assert.ok(look.strip <= 28,`${width}: the strip is 28px or less (${look.strip})`);
      const before = await page.evaluate(`window.__count()`);
      await page.evaluate(`window.__recordSale().then(() => true)`);
      assert.equal(await page.evaluate(`window.__count()`), before + 1, `${width}: the sale saved locally`);
      assert.ok(await page.evaluate(`Boolean(${status})`), `${width}: still amber after a sale, nothing blocked`);
    }
  });
});
