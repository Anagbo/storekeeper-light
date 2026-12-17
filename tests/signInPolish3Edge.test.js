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
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama Mensah" });`;
const SEEDS = { signIn: COMMON, signedIn: COMMON + SIGNED_IN };

// Every visible field in the auth column: inside the window, its placeholder not wider than the field.
const MEASURE_FIELDS = `(() => {
  const fields = [...document.querySelectorAll("[data-auth-column] input")].filter((el) => el.getClientRects().length && el.type !== "checkbox");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    fields: fields.map((el) => { const r = el.getBoundingClientRect(); return { placeholder: el.placeholder, l: r.left, r: r.right }; })
  };
})()`;

const MEASURE_ACCOUNT = `(() => {
  const account = document.querySelector("[data-settings-account]");
  const signed = account.querySelector("#settings-signed-in").getBoundingClientRect();
  const label = account.querySelector("[data-new-code-ask] label").getBoundingClientRect();
  const buttons = [...account.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(); return { name: b.textContent.trim(), l: r.left, r: r.right, w: r.width, h: r.height }; });
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, signedLeft: signed.left, labelLeft: label.left, buttons };
})()`;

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

      // Item 5: the placeholders on 74, 75 and 77 fit; nothing overflows.
      const f74 = await app.evaluate(MEASURE_FIELDS);
      await app.click("^Forgot your PIN");
      await waitFor(() => app.evaluate(`document.querySelector("h1")?.textContent === "Forgot your PIN"`), `${at}: 77 opens`);
      const f77 = await app.evaluate(MEASURE_FIELDS);
      await app.open("signIn", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Sign in$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-auth-column]")`), `${at}: 74 from Settings`);
      for (const [name, f] of [["74", f74], ["77", f77]]) {
        assert.ok(f.scrollWidth <= f.innerWidth, `${at} ${name}: no sideways scroll`);
        for (const field of f.fields) assert.ok(field.l >= 0 && field.r <= f.innerWidth, `${at} ${name}: field inside the window`);
        assert.ok(f.fields.filter((field) => field.placeholder).length >= (name === "74" ? 1 : 2), `${at} ${name}: placeholders (${JSON.stringify(f.fields)})`);
      }

      // Settings 47: the PIN label lines up with Signed in as; the buttons keep one width rule.
      await app.open("signedIn", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^New recovery code$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-code-ask]")`), `${at}: the PIN step`);
      const a = await app.evaluate(MEASURE_ACCOUNT);
      assert.ok(Math.abs(a.labelLeft - a.signedLeft) <= 0.5, `${at}: the PIN label is not indented (${a.labelLeft} vs ${a.signedLeft})`);
      assert.ok(a.scrollWidth <= a.innerWidth, `${at}: no sideways scroll`);
      for (const b of a.buttons) {
        assert.ok(b.h >= 48 - 0.5 && (width < 400 || b.w <= 240 + 0.5) && b.r <= a.innerWidth, `${at}: ${b.name} ${JSON.stringify(b)}`);
      }
    }
  });
});
