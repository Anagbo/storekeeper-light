import assert from "node:assert/strict";
import { test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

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
  const staff = [{ userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [] }];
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
      { id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null, shared, sellerCount: sellers.length, users: [{ userId: "u-2", userName: "Kofi Boateng", role: "salesperson" }] }
    ]);
    if (method === "GET" && path === phone + "/sellers") return json(200, { deviceId: "d-2", shopId, shared, sellers });
    if (method === "POST" && path === phone + "/shared") { shared = body.shared; return json(204); }
    if (method === "POST" && path === phone + "/sellers") { sellers.push({ userId: body.userId, name: "Kofi Boateng", pinSet: false }); return json(204); }
    if (method === "POST" && path === phone + "/sellers/u-2/pin") { sellers[0].pinSet = true; return json(204); }
    return json(404, { error: "not_found" });
  });
` };

const text = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await text(app)), what);
const title = (app, value) => waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === ${JSON.stringify(value)}`), value);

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

test("shared phone, owner: 82 to 89 and a seller PIN at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("owner", width, height);
      if (width < 768) await app.click("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await title(app, "Staff and devices");
      await app.click("^Kofi Boateng’s phone");
      await title(app, "Kofi Boateng’s phone");
      await shows(app, /Several people sell on this phone/, `${width}: 89`);
      await fits(app, `${width} 89 empty`);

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
      await app.evaluate(`document.querySelectorAll("[data-seller-pin] [data-pin-field] input")[1].select()`);
      await fillPin(app, 1, "9317");
      await app.click("^Save PIN$");
      await shows(app, /Seller PIN set for Kofi Boateng\./, `${width}: saved`);

      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("#shared-phone-switch"); if (!el || el.disabled) return false; el.click(); return true; })()`), `${width}: the switch`);
      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("#shared-phone-switch"); return el.checked && !el.disabled; })()`), `${width}: on`);
      await fits(app, `${width} 89 shared`);

      const stored = await app.evaluate(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), history.state])`);
      assert.equal(/931[78]/.test(stored), false, `${width}: no PIN kept`);
      await app.click("^Back$");
      await title(app, "Staff and devices");
      await shows(app, /Several people sell here/, `${width}: 82 says it is shared`);
    }
  });
});
