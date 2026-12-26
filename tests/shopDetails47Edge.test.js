import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.receipt_identity, real Edge: the Settings Shop card with Shop address, Shop phone number
// and the helper “Shown on your receipts and invoices.” at 340, 360 and 393: nothing overflows, fields and Save are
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
      await app.openMenu("^Open menu$|^Menu$");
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
      assert.equal(m.helperText, "Shown on your receipts and invoices.");
      assert.ok(m.helperVisible && m.helper.top >= m.phone.bottom, `${width}px: the helper is visible under the fields`);
      assert.ok(m.helper.h <= 42, `${width}px: the helper is one or two lines (${m.helper.h}px)`);
      assert.equal(m.helperFont, "13px", "helper lines are 13px (wide_v2, 23 Dec 2026)");
      assert.equal(m.helperColor, "rgb(71, 85, 105)");
    }
  });
});

// rules_global.receipt_identity SAVED MESSAGE (ITEM 40): after Save, “Shop details saved.” is directly
// under Save inside the Shop card and on screen at 340. No real phone keyboard exists in headless Edge:
// the keyboard case is approximated by a 340×420 viewport (about half a 900 screen) with the field focused.
const SAVED = `(() => {
  const line = document.getElementById("settings-shop-saved");
  const save = [...document.querySelectorAll("form button[type=submit]")].find((b) => b.textContent.trim() === "Save");
  if (!line || !save) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const signOut = [...document.querySelectorAll("button")].find((b) => /^Sign out$/.test(b.textContent.trim()) && b.offsetParent);
  return {
    text: line.textContent, role: line.getAttribute("role"), line: box(line), save: box(save),
    inCard: !!line.closest("section[aria-labelledby=settings-shop]") && line.closest("form") === save.closest("form"),
    nextToSave: save.nextElementSibling === line, font: getComputedStyle(line).fontSize,
    signOutTop: signOut ? signOut.getBoundingClientRect().top : null,
    focused: document.activeElement?.id || "", ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

test("Settings Shop card: “Shop details saved.” under Save, inside the card, visible at 340 (also with a short, keyboard-sized screen)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const [height, field, text] of [[900, "settings-shop-phone", "7"], [420, "settings-shop-phone", "8"]]) {
      await app.open("s", 340, 900);
      await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await waitFor(() => app.evaluate(`document.getElementById("settings-shop-address")?.value ? true : null`), "the Shop card");
      await app.evaluate(`(() => { const el = document.getElementById(${JSON.stringify(field)}); el.scrollIntoView({ block: "center" }); el.focus(); el.setSelectionRange(el.value.length, el.value.length); return true; })()`);
      if (height !== 900) await app.send("Emulation.setDeviceMetricsOverride", { width: 340, height, deviceScaleFactor: 2, mobile: true });
      await app.type(text);
      const typed = await app.evaluate(`(() => { const save = [...document.querySelectorAll("form button[type=submit]")].find((b) => b.textContent.trim() === "Save"); return document.getElementById(${JSON.stringify(field)}).value + " | focus " + document.activeElement?.id + " | save disabled " + save?.disabled; })()`);
      assert.match(typed, /save disabled false$/, `${height}: the edit enables Save (${typed})`);
      await app.click("^Save$");
      await waitFor(() => app.evaluate(SAVED), `${height}: the saved line`);
      await sleep(300);
      const s = await app.evaluate(SAVED);
      assert.equal(s.text, "Shop details saved.");
      assert.equal(s.role, "status");
      assert.ok(s.inCard && s.nextToSave, `${height}: inside the Shop card, right after Save (${JSON.stringify([s.inCard, s.nextToSave])})`);
      assert.ok(s.line.top >= s.save.bottom, `${height}: below Save (${s.line.top} ≥ ${s.save.bottom})`);
      assert.equal(s.font, "17px");
      assert.ok(s.line.left >= 0 && s.line.right <= 340 && s.sw <= s.iw, `${height}: nothing overflows`);
      assert.ok(s.line.top >= 0 && s.line.bottom <= s.ih, `${height}: on screen (${s.line.top}–${s.line.bottom} of ${s.ih})`);
      if (s.signOutTop !== null) assert.ok(s.line.bottom <= s.signOutTop, `${height}: above Sign out`);
      assert.equal(s.focused, field, `${height}: the field kept focus (keyboard stays open)`);
    }
  });
});
