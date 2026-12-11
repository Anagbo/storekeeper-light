import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Settings 47 in real Edge: Sign out and New recovery code stack full width below 400px and sit side by
// side above; on wide the inline PIN prompt grows the Shop card (heading never cut), focus goes to the
// first PIN box, and Cancel or Escape return the focus to the opener.
const SEEDS = { signedIn: `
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
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama Mensah" });` };
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const openSettings = async (app, width, height) => {
  await app.open("signedIn", width, height);
  if (width < 768) await app.click("^Open menu$|^Menu$");
  await app.click("^Settings$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-account] button")`), "the account buttons");
  await sleep(200);
};

test("Settings 47: Sign out and New recovery code stack at 340 and 390, side by side at 768", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[340, 740], [390, 844], [768, 1024]]) {
      await openSettings(app, width, height);
      const b = await app.evaluate(`(() => {
        const list = [...document.querySelectorAll("[data-settings-account] button")].filter((x) => /^(Sign out|New recovery code)$/.test(x.textContent.trim())).map((x) => { const r = x.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(x).lineHeight) || 24; return { name: x.textContent.trim(), l: r.left, r: r.right, t: r.top, w: r.width, h: r.height, lines: Math.round((x.scrollHeight - 0) / lh) }; });
        return { list, scrollWidth: document.documentElement.scrollWidth, innerWidth };
      })()`);
      assert.equal(b.list.length, 2, `${width}px: both buttons`);
      const [a, c] = b.list;
      assert.ok(b.scrollWidth <= b.innerWidth, `${width}px: no sideways scroll`);
      for (const x of b.list) assert.ok(x.h >= 48 - 0.5 && (width >= 400 || x.h < 70), `${width}px: ${x.name} is ${x.h}px high (one line)`);
      if (width < 400) {
        assert.ok(c.t >= a.t + a.h - 0.5, `${width}px: stacked`);
        assert.ok(Math.abs(a.w - c.w) <= 0.5 && a.w > 240, `${width}px: both full width (${a.w}, ${c.w})`);
      } else assert.ok(Math.abs(a.t - c.t) <= 0.5, `${width}px: side by side`);
    }
  });
});

test("Settings 47 wide: the PIN prompt grows the Shop card, focuses the first box, Cancel and Escape return focus to the opener", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[768, 800], [1280, 800]]) {
      await openSettings(app, width, height);
      for (const closer of ["cancel", "escape"]) {
        await app.click("^New recovery code$");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-code-ask]")`), `${width}px: the PIN step`);
        await sleep(300);
        const m = await app.evaluate(`(() => {
          const h = document.querySelector("#settings-pane-shop").getBoundingClientRect();
          const col = document.querySelector("[data-settings-detail]").getBoundingClientRect();
          const body = document.querySelector("[data-settings-pane-body]");
          const card = document.querySelector("[data-settings-pane=shop]").getBoundingClientRect();
          const active = document.activeElement;
          return { headTop: h.top, colTop: col.top, bodyScrolls: body.scrollHeight > body.clientHeight + 1, cardBottom: card.bottom, pinFocus: !!active.closest("[data-pin-field]"), innerWidth, scrollWidth: document.documentElement.scrollWidth };
        })()`);
        assert.ok(m.headTop >= m.colTop - 0.5 && m.headTop >= 0, `${width}px: Shop heading fully visible (${m.headTop} vs ${m.colTop})`);
        assert.equal(m.bodyScrolls, false, `${width}px: the card does not scroll inside itself`);
        assert.ok(m.pinFocus, `${width}px: focus is in the first PIN box`);
        if (closer === "cancel") await app.click("^Cancel$");
        else await app.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
        await waitFor(() => app.evaluate(`!document.querySelector("[data-new-code-ask]") && document.activeElement?.textContent.trim() === "New recovery code"`), `${width}px: ${closer} returns focus to the opener`);
      }
    }
  });
});
