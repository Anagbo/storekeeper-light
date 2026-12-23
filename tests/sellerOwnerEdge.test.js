import assert from "node:assert/strict";
import { test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The shared phone, owner's side, in real Edge at 360 and 1280 against a fake server in the page: from
// Settings to a phone row (82), Phone (89), add a person, set their seller PIN (88 owner sets) and
// switch sharing on. No sideways scroll, nothing cut off, targets 48px or taller.
const SEEDS = { owner: `
  const shopId = await openFreshShop();
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const staff = [
    { userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [] },
    { userId: "u-3", name: "Esi Owusu", phone: "+233201112222", role: "salesperson", devices: [] }
  ];
  let shared = false;
  let sellers = [];
  window.__calls = [];
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    const method = init.method;
    if (path.startsWith("/v1/sync")) return json(404, { error: "not_found" });
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId] });
    window.__calls.push(method + " " + path.replace(shopId, "{shopId}"));
    const phone = "/v1/shops/" + shopId + "/devices/d-2";
    if (method === "GET" && path === "/v1/shops/" + shopId + "/staff") return json(200, staff);
    if (method === "GET" && path === "/v1/devices") return json(200, [
      { id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, shared: false, sellerCount: 0, users: [{ userId: "owner-1", userName: "Ama Mensah", role: "owner" }] },
      { id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null, shared, sellerCount: sellers.length, signedInUserId: "u-2", users: [{ userId: "u-3", userName: "Esi Owusu", role: "salesperson" }, { userId: "u-2", userName: "Kofi Boateng", role: "salesperson" }] }
    ]);
    if (method === "GET" && path === phone + "/sellers") return json(200, { deviceId: "d-2", shopId, shared, sellers });
    if (method === "POST" && path === phone + "/shared") { shared = body.shared; return json(204); }
    if (method === "POST" && path === phone + "/sellers") { sellers.push({ userId: body.userId, name: "Kofi Boateng", pinSet: false }); return json(204); }
    if (method === "POST" && path === phone + "/sellers/u-2/pin") { sellers[0].pinSet = true; return json(204); }
    if (method === "POST" && path === "/v1/devices/d-2/remove") return json(204);
    return json(404, { error: "not_found" });
  });
` };

const text = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await text(app)), what);
// 82 on wide is a pane of Settings (wide_v2 F): its title is the pane's.
const title = (app, value) => waitFor(() => app.evaluate(`(document.querySelector("#settings-pane-staff") ?? document.querySelector("main h1"))?.textContent === ${JSON.stringify(value)}`), value);

async function fits(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
  const small = await app.evaluate(`[...document.querySelectorAll("main button, main label[for=shared-phone-switch], [data-wide-dialog] button")].filter((el) => el.offsetParent && el.getBoundingClientRect().height < 47.5).map((el) => el.textContent.trim() || el.getAttribute("aria-label"))`);
  assert.deepEqual(small, [], `${where}: 48px targets`);
}

async function fillPin(app, index, value) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("[data-seller-pin] [data-pin-field] input")[${index}]; if (!el) return false; el.focus(); return true; })()`), `PIN field ${index}`);
  await app.type(value);
}

async function pressEnter(app) {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r" });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

const box = (app, selector) => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { width: r.width, height: r.height, top: r.top, bottom: r.bottom }; })()`);
const pinSaves = (app) => app.evaluate(`window.__calls.filter((call) => call.endsWith("/sellers/u-2/pin")).length`);
const focusSecondPin = (app) => app.evaluate(`document.querySelectorAll("[data-seller-pin] [data-pin-field] input")[1].focus()`);

// The phone has no Remove beside the row; wide has a quiet one, 44px or more. Both ask first, from 88
// too, and Cancel puts focus back (on the phone, on the person's row with the thin ring).
async function removeAsks(app, width) {
  const ask = /Remove Kofi Boateng from this phone\? Their earlier sales stay\./;
  const wide = width >= 768;
  const rowRemove = await box(app, "[data-seller-remove]");
  assert.equal(Boolean(rowRemove), wide, `${width}: Remove on the row only on wide`);
  if (wide) {
    assert.ok(rowRemove.height >= 44 && rowRemove.width >= 44, `${width}: Remove tap area`);
    assert.equal(await app.evaluate(`getComputedStyle(document.querySelector("[data-seller-remove]")).borderTopWidth`), "0px", `${width}: a text button`);
    await app.click("^Remove Kofi Boateng$");
    await shows(app, ask, `${width}: the row asks`);
    await app.click("^Cancel$");
  }
  // A real tap focuses the row it presses; a scripted click does not.
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("[data-seller-open]"); if (!el || el.disabled) return false; el.focus(); return true; })()`), `${width}: the row`);
  await app.click("^Kofi Boateng, Seller PIN set$");
  const remove = await box(app, "[data-seller-pin-remove]");
  assert.ok(remove.height >= 44, `${width}: Remove from this phone tap area`);
  assert.ok(remove.top >= (await box(app, "[data-seller-pin-save]")).bottom, `${width}: below Save PIN`);
  await app.click(`^${t("sharedPhone.removeFromPhone")}$`);
  await shows(app, ask, `${width}: 88 asks`);
  await fits(app, `${width} remove question`);
  await app.click("^Cancel$");
  await waitFor(() => app.evaluate(`!!document.activeElement?.hasAttribute("data-seller-open")`), `${width}: focus back on the row`);
  const ring = await app.evaluate(`(() => { const cs = getComputedStyle(document.activeElement); return cs.outlineStyle === "none" ? "none" : cs.outlineWidth; })()`);
  assert.ok(["none", "2px"].includes(ring), `${width}: no heavy ring (${ring})`);
  assert.equal(await app.evaluate(`window.__calls.some((call) => call.endsWith("/remove"))`), false, `${width}: nothing removed`);
}

test("shared phone, owner: 82 to 89 and a seller PIN at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("owner", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await title(app, "Staff and devices");
      await app.click("^Kofi Boateng’s phone");
      await title(app, "Kofi Boateng’s phone");
      await shows(app, /Several people sell on this phone/, `${width}: 89`);
      await fits(app, `${width} 89 empty`);

      await shows(app, /Add a person/, `${width}: the add button`);
      assert.ok((await box(app, "[data-seller-add-open]")).height <= 56, `${width}: Add a person is one line`);
      await app.click(`${t("sharedPhone.add")}$`);
      await app.click("^Kofi Boateng$");
      await shows(app, /Kofi Boateng was added to this phone\./, `${width}: added`);
      await app.click("^Kofi Boateng, Seller PIN not set$");
      await shows(app, /Set a seller PIN for Kofi Boateng/, `${width}: 88`);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-seller-pin] [data-pin-box]").length`), 8, `${width}: two fields of four boxes`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-seller-pin]")`), width >= 768, `${width}: a dialog on wide only`);
      await fillPin(app, 0, "9317");
      await fillPin(app, 1, "9318");
      await shows(app, /The two PINs do not match\./, `${width}: the mismatch`);
      await fits(app, `${width} 88`);
      // Enter does nothing while Save PIN is off.
      await focusSecondPin(app);
      await pressEnter(app);
      await sleep(300);
      assert.equal(await pinSaves(app), 0, `${width}: Enter while disabled`);

      const form = await box(app, "[data-seller-pin]");
      const save = await box(app, "[data-seller-pin-save] button");
      assert.ok(save.width >= form.width - 1, `${width}: Save PIN is full width (${save.width} of ${form.width})`);
      if (width < 768) {
        // The keyboard takes the bottom of the screen: Save PIN and the box being typed stay in view.
        await app.send("Emulation.setDeviceMetricsOverride", { width, height: 420, deviceScaleFactor: 2, mobile: true });
        await waitFor(async () => {
          const button = await box(app, "[data-seller-pin-save] button");
          const typed = await app.evaluate(`document.activeElement.getBoundingClientRect().top`);
          return button.bottom <= 421 && typed >= 0;
        }, `${width}: Save PIN above the keyboard`);
        await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
      }

      await app.evaluate(`document.querySelectorAll("[data-seller-pin] [data-pin-field] input")[1].select()`);
      await fillPin(app, 1, "9317");
      await focusSecondPin(app);
      await pressEnter(app);
      await shows(app, /Seller PIN set for Kofi Boateng\./, `${width}: Enter saves`);
      assert.equal(await pinSaves(app), 1, `${width}: saved once`);
      await removeAsks(app, width);

      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("#shared-phone-switch"); if (!el || el.disabled) return false; el.click(); return true; })()`), `${width}: the switch`);
      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("#shared-phone-switch"); return el.checked && !el.disabled; })()`), `${width}: on`);
      await title(app, t("staff.sharedPhoneName"));
      await fits(app, `${width} 89 shared`);

      const stored = await app.evaluate(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), history.state])`);
      assert.equal(/931[78]/.test(stored), false, `${width}: no PIN kept`);
      await app.click("^Back$");
      await title(app, "Staff and devices");
      await shows(app, /Several people sell here/, `${width}: 82 says it is shared`);
      await shows(app, new RegExp(`${t("staff.sharedPhoneName")}\\s+${t("staff.sharedPhoneUser", { name: "Kofi Boateng", seen: "Last seen" })}`), `${width}: 82 titles it Shared phone`);
      await fits(app, `${width} 82 shared`);
    }
  });
});

// The same shop with a long name on a shared phone last seen yesterday: the longest line 82 and 89 show.
const LONG_NAME = "Kelvin Kwabena Owusu-Ansah";
const LONG = { owner: SEEDS.owner
  .replaceAll("Kofi Boateng", LONG_NAME)
  .replace("let shared = false;", "let shared = true;")
  .replace("lastSeenAt: Date.now() - 60000", "lastSeenAt: new Date().setHours(0, 0, 0, 0) - 21240000") };

test("shared phone, long line: 82 and 89 wrap it whole at 340, 360, 393 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  const line = t("staff.sharedPhoneUser", { name: LONG_NAME, seen: t("staff.lastSeenYesterday", { time: "18:06" }) });
  // Every character of the element is inside it and its card, and nothing hides an overflow.
  const whole = (app, find) => app.evaluate(`(() => {
    const el = ${find};
    if (!el) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const outer = (el.closest("[data-staff-list] > div") ?? el.closest("main")).getBoundingClientRect();
    const inside = [...range.getClientRects()].every((r) => r.left >= outer.left - 0.5 && r.right <= outer.right + 0.5);
    return { text: el.textContent, inside, clipped: el.scrollWidth > el.clientWidth + 1, ellipsis: getComputedStyle(el).textOverflow === "ellipsis", lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size };
  })()`);
  await withEdgeApp({ seeds: LONG }, async (app) => {
    for (const [width, height] of [[340, 740], [360, 740], [393, 851], [1280, 800]]) {
      await app.open("owner", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await title(app, "Staff and devices");
      await shows(app, /Several people sell here/, `${width}: 82`);
      const row = await whole(app, `[...document.querySelectorAll("[data-staff-list=staff-phones] span")].find((el) => el.textContent === ${JSON.stringify(line)})`);
      assert.deepEqual([row?.text, row?.inside, row?.clipped, row?.ellipsis], [line, true, false, false], `${width}: the row on 82`);
      if (width < 768) assert.ok(row.lines > 1, `${width}: wraps (${row.lines})`);
      await fits(app, `${width} 82 long`);

      await app.click(`^${t("staff.sharedPhoneName")}, `);
      await title(app, t("staff.sharedPhoneName"));
      await shows(app, /Several people sell on this phone/, `${width}: 89`);
      const seen = await whole(app, `document.querySelector("[data-phone-seen]")`);
      assert.deepEqual([seen?.text, seen?.inside, seen?.clipped, seen?.ellipsis], [line, true, false, false], `${width}: the line on 89`);
      await fits(app, `${width} 89 long`);
    }
  });
});

test("remove this phone, owner: at the bottom of 89, asks first, then 82 says Phone removed at 360, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [768, 1024], [1280, 800]]) {
      await app.open("owner", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await title(app, "Staff and devices");
      await app.click("^Kofi Boateng’s phone");
      await shows(app, /Several people sell on this phone/, `${width}: 89`);
      await shows(app, /Remove this phone/, `${width}: the button`);
      const open = await box(app, "[data-phone-remove-open]");
      assert.ok(open.height >= 48, `${width}: 48px tall (${open.height})`);
      if (width < 768) assert.ok(open.width >= 300, `${width}: full width on phone (${open.width})`);
      else assert.ok(Math.abs(open.width - 240) <= 1, `${width}: min(pane, 240px) on wide (${open.width})`);
      const look = await app.evaluate(`(() => { const b = document.querySelector("[data-phone-remove-open]"); const zone = b.parentElement; const add = document.querySelector("[data-seller-add-open]"); return { border: getComputedStyle(b).borderTopWidth, look: b.dataset.look, hairline: getComputedStyle(zone).borderTopWidth, above: b.getBoundingClientRect().top - zone.getBoundingClientRect().top, belowAdd: add ? zone.getBoundingClientRect().top >= add.getBoundingClientRect().bottom : null }; })()`);
      assert.equal(look.look, "danger", `${width}: the danger look of Remove {name}`);
      assert.notEqual(look.border, "0px", `${width}: outlined`);
      if (width < 768) {
        assert.notEqual(look.hairline, "0px", `${width}: hairline above`);
        assert.equal(look.above - parseFloat(look.hairline), 24,`${width}: 24px above the button`);
      } else assert.equal(look.hairline, "0px", `${width}: no hairline on wide`);
      assert.notEqual(look.belowAdd, false, `${width}: under Add a person`);
      await fits(app, `${width} 89 with Remove this phone`);
      await app.click("^Remove this phone$");
      await shows(app, /Remove this phone\?[\s\S]*Past sales stay in your records\./, `${width}: the question`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-phone-remove-confirm]")`), width >= 768, `${width}: a dialog on wide only`);
      await fits(app, `${width} the question`);
      await app.click("^Cancel$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-phone-remove-open]") && !document.querySelector("[data-phone-remove-confirm]")`), `${width}: closed`);
      assert.equal(await app.evaluate(`window.__calls.some((call) => call.endsWith("/remove"))`), false, `${width}: Cancel removes nothing`);
      await app.click("^Remove this phone$");
      await app.click("^Remove phone$");
      await title(app, "Staff and devices");
      await shows(app, /Phone removed/, `${width}: the notice`);
      assert.equal(await app.evaluate(`window.__calls.filter((call) => call === "POST /v1/devices/d-2/remove").length`), 1, `${width}: removed once`);
      await fits(app, `${width} 82 after removing`);
    }
  });
});
