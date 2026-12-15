import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.receipt_identity, real Edge: the Settings Shop card with Shop address, Shop phone number
// and the helper “Shown on your receipts.” at 340, 360 and 393: nothing overflows, fields and Save are
// 48px or taller, the helper is visible under the fields.
const SEED = `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  await startShops();
  await setPreference("posSetupCompleted", true);
  await saveShopName("Ama’s Shop", { details: { address: "Shop 12, Kejetia Market, Kumasi, Ashanti Region, Ghana, near the big lorry station", phone: "024 412 3456" } });`;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const CARD = `(() => {
  const address = document.getElementById("settings-shop-address");
  const phone = document.getElementById("settings-shop-phone");
  const helper = document.getElementById("settings-shop-details-helper");
  if (!address || !phone || !helper) return null;
  const save = [...document.querySelectorAll("form button[type=submit]")].find((b) => b.textContent.trim() === "Save");
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: r.height }; };
  return {
    address: box(address), phone: box(phone), helper: box(helper), save: save ? box(save) : null,
    helperText: helper.textContent, helperVisible: helper.checkVisibility({ visibilityProperty: true }),
    helperFont: getComputedStyle(helper).fontSize, helperColor: getComputedStyle(helper).color,
    addressValue: address.value, phoneValue: phone.value,
    sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

test("Settings Shop card: address, phone and helper fit at 340, 360 and 393", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [340, 360, 393]) {
      await app.open("s", width, 900);
      await app.click("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await sleep(300);
      const m = await waitFor(() => app.evaluate(CARD).then((v) => (v?.addressValue ? v : null)), `${width}px: the Shop card`);
      assert.equal(m.iw, width);
      assert.ok(m.sw <= m.iw, `${width}px: no horizontal overflow (${m.sw})`);
      for (const [name, r] of [["address", m.address], ["phone", m.phone], ["helper", m.helper], ["Save", m.save]]) {
        assert.ok(r, `${width}px: ${name} exists`);
        assert.ok(r.left >= 0 && r.right <= width, `${width}px: ${name} inside the screen (${r.left}–${r.right})`);
      }
      for (const [name, r] of [["address", m.address], ["phone", m.phone], ["Save", m.save]]) assert.ok(r.h >= 48, `${width}px: ${name} is ${r.h}px`);
      assert.equal(m.phoneValue, "024 412 3456", "the saved phone fills the field");
      assert.equal(m.helperText, "Shown on your receipts.");
      assert.ok(m.helperVisible && m.helper.top >= m.phone.bottom, `${width}px: the helper is visible under the fields`);
      assert.equal(m.helperFont, "15px");
      assert.equal(m.helperColor, "rgb(71, 85, 105)");
    }
  });
});
