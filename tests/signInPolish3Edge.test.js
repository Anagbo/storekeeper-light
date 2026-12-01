import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// UI polish 3 on the sign-in screens in real Edge at 340 (and 390): the PIN focus ring follows the
// boxes and nothing overflows.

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
  await saveShopName("Ama’s Shop");
  await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });
`;
const SEEDS = { signIn: COMMON };

const PIN_RING = `(() => {
  const input = [...document.querySelectorAll("[data-pin-field] input")][0];
  input.focus();
  return true;
})()`;

const MEASURE_PIN = `(() => {
  const field = document.querySelector("[data-pin-field]");
  const input = field.querySelector("input");
  const active = field.querySelector("[data-pin-active]");
  const r = active?.getBoundingClientRect();
  const ring = active ? getComputedStyle(active).boxShadow : "";
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    activeCount: field.querySelectorAll("[data-pin-active]").length,
    ring, radius: active ? getComputedStyle(active).borderTopLeftRadius : "",
    inputOutline: getComputedStyle(input).outlineStyle,
    rowOutline: getComputedStyle(input.parentElement).outlineStyle,
    left: r ? r.left - 4 : 0, right: r ? r.right + 4 : 0, height: r ? r.height : 0
  };
})()`;

test("sign-in polish 3 in Edge at 340 and 390", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[340, 740], [390, 844]]) {
      const at = String(width);
      await app.open("signIn", width, height);
      await app.click("^Sign in to sync$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-pin-field]")`), `${at}: 74 opens`);
      await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await app.evaluate(PIN_RING);
      await sleep(100);
      const m = await app.evaluate(MEASURE_PIN);
      assert.equal(m.activeCount, 1, `${at}: one active box`);
      assert.match(m.ring, /rgb\(15, 23, 42\)/, `${at}: the dark ring (${m.ring})`);
      assert.equal(m.radius, "12px", `${at}: the ring follows the rounded box`);
      assert.equal(m.inputOutline, "none", `${at}: the input draws no square outline`);
      assert.equal(m.rowOutline, "none", `${at}: the row draws no square outline`);
      assert.ok(m.height >= 48, `${at}: boxes 48px or taller (${m.height})`);
      assert.ok(m.left >= 0 && m.right <= m.innerWidth, `${at}: the ring is inside the window`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
    }
  });
});
