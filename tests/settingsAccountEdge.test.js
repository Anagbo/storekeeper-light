import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Settings 47 in real Edge: Sign out and New recovery code stack full width on phones and sit side by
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
  if (width < 768) await app.openMenu("^Open menu$|^Menu$");
  await app.click("^Settings$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-account] button")`), "the account buttons");
  await sleep(200);
};

test("Settings 47: Sign out and New recovery code stack at 340 and 393, side by side at 768", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[340, 740], [393, 852], [768, 1024]]) {
      await openSettings(app, width, height);
      const b = await app.evaluate(`(() => {
        const list = [...document.querySelectorAll("[data-settings-account] button")].filter((x) => /^(Sign out|New recovery code)$/.test(x.textContent.trim())).map((x) => { const r = x.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(x).lineHeight) || 24; return { name: x.textContent.trim(), l: r.left, r: r.right, t: r.top, w: r.width, h: r.height, lines: Math.round((x.scrollHeight - 0) / lh) }; });
        return { list, scrollWidth: document.documentElement.scrollWidth, innerWidth };
      })()`);
      assert.equal(b.list.length, 2, `${width}px: both buttons`);
      const [a, c] = b.list;
      assert.ok(b.scrollWidth <= b.innerWidth, `${width}px: no sideways scroll`);
      for (const x of b.list) assert.ok(x.h >= 48 - 0.5 && (width >= 400 || x.h < 70), `${width}px: ${x.name} is ${x.h}px high (one line)`);
      if (width < 768) {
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
        const m = await waitFor(() => app.evaluate(`(() => {
          const form = document.querySelector("[data-new-code-ask]");
          if (!form?.querySelector("[data-pin-field] input") || !document.activeElement?.closest("[data-pin-field]")) return null;
          const h = document.querySelector("#settings-pane-shop").getBoundingClientRect();
          const col = document.querySelector("[data-settings-detail]").getBoundingClientRect();
          const body = document.querySelector("[data-settings-pane-body]");
          const card = document.querySelector("[data-settings-pane=shop]").getBoundingClientRect();
          const active = document.activeElement;
          const actions = [...form.querySelectorAll('button[type="submit"], [data-look="leave"]')];
          return { headTop: h.top, colTop: col.top, bodyScrolls: body.scrollHeight > body.clientHeight + 1, cardBottom: card.bottom, pinFocus: !!active.closest("[data-pin-field]"), innerWidth, scrollWidth: document.documentElement.scrollWidth,
            formRight: form.getBoundingClientRect().right, actions: actions.map((button) => button.getBoundingClientRect().toJSON()) };
        })()`), `${width}px: recovery form, actions and focused PIN field`);
        assert.ok(m.headTop >= m.colTop - 0.5 && m.headTop >= 0, `${width}px: Shop heading fully visible (${m.headTop} vs ${m.colTop})`);
        assert.equal(m.bodyScrolls, false, `${width}px: the card does not scroll inside itself`);
        assert.ok(m.pinFocus, `${width}px: focus is in the first PIN box`);
        assert.equal(m.actions.length, 2);
        // wide_v2 B, C: one row, Cancel to the left of the action at the right end of the form, none as wide as the form.
        const [cancel, submit] = m.actions;
        for (const action of m.actions) assert.ok(action.width <= 260 && action.height >= 48, `${width}px: a recovery action is as wide as its words (${action.width}x${action.height})`);
        // The narrow pane of a 768px window has no room for both in one row: Cancel is then in the row above.
        const sameRow = cancel.right <= submit.left && Math.abs(cancel.top - submit.top) <= 1;
        assert.ok(sameRow || (width < 1024 && cancel.bottom <= submit.top), `${width}px: Cancel is to the left, in the same row`);
        assert.ok(Math.abs(submit.right - m.formRight) <= 1, `${width}px: the action is at the right of the form (${submit.right} of ${m.formRight})`);
        if (closer === "cancel") await app.click("^Cancel$");
        else await app.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
        await waitFor(() => app.evaluate(`!document.querySelector("[data-new-code-ask]") && document.activeElement?.textContent.trim() === "New recovery code"`), `${width}px: ${closer} returns focus to the opener`);
      }
    }
  });
});
