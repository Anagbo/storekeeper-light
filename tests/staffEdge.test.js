import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Staff and devices (82 to 84) in a real browser at 360, 800 and 1280px against a fake server in the page
// (setAuthFetch): the owner opens the screens from Settings, adds a salesperson (phone_in_use first, under
// the Phone field), opens the new person and removes them; a salesperson has no row and the route goes
// Home; offline the soft grey line shows instead of any list.
const signedInOwner = (role) => `
  const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: ${JSON.stringify(role)}, shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: ${JSON.stringify(role)} }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const staff = [{ userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [{ id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null }] }];
  window.__calls = [];
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    const method = init.method;
    if (path.startsWith("/v1/sync")) return json(404, { error: "not_found" });
    window.__calls.push(method + " " + path);
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: ${JSON.stringify(role)}, shopIds: [shopId] });
    if (method === "GET" && path === "/v1/shops/" + shopId + "/staff") return json(200, staff);
    if (method === "GET" && path === "/v1/devices") {
      const theirs = staff.flatMap((person) => person.devices.map((device) => ({ ...device, users: [{ userId: person.userId, userName: person.name, role: "salesperson" }] })));
      return json(200, [{ id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, users: [{ userId: "owner-1", userName: "Ama Mensah", role: "owner" }] }, ...theirs]);
    }
    if (method === "POST" && path === "/v1/shops/" + shopId + "/staff") {
      const body = JSON.parse(init.body);
      if (body.phone === "+233201111111") return json(409, { error: "phone_in_use" });
      staff.push({ userId: "u-" + (staff.length + 2), name: body.name, phone: body.phone, role: "salesperson", devices: [] });
      return json(201, { userId: "u-new" });
    }
    const removed = /^\\/v1\\/shops\\/[^/]+\\/staff\\/([^/]+)\\/remove$/.exec(path);
    if (method === "POST" && removed) {
      staff.splice(staff.findIndex((person) => person.userId === removed[1]), 1);
      return json(204);
    }
    return json(404, { error: "not_found" });
  });
`;
const seeds = {
  owner: signedInOwner("owner"),
  offline: `Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });\n${signedInOwner("owner")}`,
  salesperson: `${signedInOwner("salesperson")}
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute("StaffAndDevices");`
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [[360, 740], [800, 1100], [1280, 800]];

const mainText = (app) => app.evaluate(`document.querySelector("main").innerText`);
const shows = (app, re, what) => waitFor(async () => re.test(await mainText(app)), what);
// Focuses a field (its whole text selected, so typing replaces it) and types into it.
async function fill(app, selector, text) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select?.(); return true; })()`), selector);
  await app.type(text);
}
const addDisabled = (app) => app.evaluate(`[...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Add salesperson")?.disabled`);

// 82 on wide is a pane of Settings (wide_v2 F): its title is the pane's.
const ON_82 = `(document.querySelector("#settings-pane-staff") ?? document.querySelector("main h1"))?.textContent === "Staff and devices"`;
async function openStaff(app, caseName, width, height) {
  await app.open(caseName, width, height);
  if (width < 768) await app.openMenu("^Open menu$|^Menu$");
  await app.click("^Settings$");
  await app.click("^Staff and devices");
  await waitFor(() => app.evaluate(ON_82), "82");
}

async function noOverflow(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
}

test("staff in the browser: the owner adds and removes a salesperson at 360, 800 and 1280", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await openStaff(app, "owner", width, height);
      await shows(app, /Kofi Boateng/, `${width}: the salesperson`);
      const list = await mainText(app);
      for (const seen of [/You/, /Owner · 024 412 3456/, /Salesperson · 020 876 5432/, /This phone/, /This one/, /You · now/, /Kofi Boateng’s phone/,/Last seen today, \d\d:\d\d/]) assert.match(list, seen, `${width}: 82 shows ${seen}`);
      await noOverflow(app, `${width} 82`);

      // 84: disabled until all three are valid; phone_in_use under the Phone field; then added.
      await app.click("Add a salesperson$");
      await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Add a salesperson"`), "84");
      assert.equal(await addDisabled(app), true, `${width}: Add salesperson starts disabled`);
      assert.match(await mainText(app), /They sign in on their own phone with this number and PIN\./);
      await fill(app, "main input[data-field-type=personName]", "Esi Owusu");
      await fill(app, "main input[type=tel]", "0201111111");
      await fill(app, "main [data-pin-field] input", "305718");
      await waitFor(async () => (await addDisabled(app)) === false, `${width}: Add salesperson enabled`);
      await noOverflow(app, `${width} 84`);
      await app.click("^Add salesperson$");
      await shows(app, /This phone number already has a StoreKeeper account\./, `${width}: phone_in_use`);
      const under = await app.evaluate(`(() => { const tel = document.querySelector("main input[type=tel]").getBoundingClientRect(); const line = [...document.querySelectorAll("[data-auth-error]")].find((el) => /already has/.test(el.textContent)).getBoundingClientRect(); return line.top >= tel.bottom; })()`);
      assert.equal(under, true, `${width}: the phone_in_use line is under the Phone field`);
      await fill(app, "main input[type=tel]", "0241234567");
      await app.click("^Add salesperson$");
      await waitFor(() => app.evaluate(ON_82), `${width}: back on 82`);
      await shows(app, /Esi Owusu was added\./, `${width}: the added notice`);
      assert.match(await mainText(app), /Salesperson · 024 123 4567/);

      // 83: details and note; Remove asks first; removed returns to 82 without the person.
      await app.click("^Esi Owusu");
      await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Esi Owusu"`), "83");
      const page = await mainText(app);
      for (const seen of [/Role/, /Salesperson/, /Phone number/, /024 123 4567/, /Shop/, /Not seen yet/, /Before you move or remove Esi Owusu, ask them to open StoreKeeper/]) assert.match(page, seen, `${width}: 83 shows ${seen}`);
      assert.doesNotMatch(page, /Move to another shop/);
      await noOverflow(app, `${width} 83`);
      await app.click("^Remove Esi Owusu$");
      await waitFor(() => app.evaluate(`/Remove Esi Owusu\\? Their phone will stop selling\\. Sales they already made stay\\./.test(document.body.innerText)`), `${width}: the question`);
      await app.click("^Remove$");
      await waitFor(() => app.evaluate(ON_82), `${width}: back on 82 after remove`);
      await shows(app, /Esi Owusu was removed\./, `${width}: the removed notice`);
      await sleep(200);
      assert.equal((await mainText(app)).match(/Esi Owusu/g).length, 1, `${width}: only the notice names Esi`);
      const calls = await app.evaluate("window.__calls");
      assert.ok(calls.some((call) => /^POST \/v1\/shops\/[^/]+\/staff$/.test(call)), `${width}: add call`);
      assert.ok(calls.some((call) => /^POST \/v1\/shops\/[^/]+\/staff\/u-3\/remove$/.test(call)), `${width}: remove call`);
    }
  });
});

test("staff in the browser: a salesperson has no row and the route goes Home; offline shows the grey line", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("salesperson", width, height);
      await app.toHome();
      await waitFor(() => app.evaluate(`!!document.querySelector("main") && document.querySelector("main h1")?.textContent !== "Staff and devices" && /Money in today/i.test(document.querySelector("main").innerText)`), `${width}: Home`);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await shows(app, /Sign out/, `${width}: salesperson Settings`);
      assert.doesNotMatch(await app.evaluate("document.body.innerText"), /Staff and devices/, `${width}: no row`);
      assert.equal((await app.evaluate("window.__calls")).some((call) => /staff|devices/.test(call)), false, `${width}: no staff call`);

      await openStaff(app, "offline", width, height);
      await shows(app, /Connect to the internet to see your staff\./, `${width}: offline line`);
      const text = await mainText(app);
      assert.doesNotMatch(text, /Kofi|This phone|Add a salesperson/, `${width}: no list offline`);
      assert.equal((await app.evaluate("window.__calls")).some((call) => /staff|devices/.test(call)), false, `${width}: nothing asked offline`);
      await noOverflow(app, `${width} offline`);
    }
  });
});
