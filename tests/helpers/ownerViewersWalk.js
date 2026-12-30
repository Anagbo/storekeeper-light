import assert from "node:assert/strict";
import { waitFor, withEdgeApp } from "./edgeApp.js";
import { GOOD_LAYOUT, layoutOf, sizeName } from "./roleWalk.js";
import { picture } from "./viewerShopsApp.js";

// Staff and devices of an owner who adds and removes owners who may only look (rules_global.view_only_owner), at the
// sizes given: the list, the form, his page, the question; and an owner without the right and a salesperson, for whom
// nothing is new. Two files share it (ownerViewersEdge, ownerViewersWideEdge.test.js), so that they run side by side.

const LONG_NAME = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";
const PIN = "305718";

const seedOf = ({ role = "owner", manages = true, count = 1 }) => `
  const shopId = await openFreshShop();
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  const { CAPABILITIES } = await import("./src/sync/capabilities.js");
  const account = { userId: "owner-1", role: ${JSON.stringify(role)}, ...(${role === "owner"} && { capabilities: [...CAPABILITIES].filter((name) => ${manages} || name !== "manage_viewers"), limits: {}, planId: "pilot" }) };
  await appDb.meta.put({ key: "auth", refreshToken: "stub", refreshExpiresAt: Date.now() + 86_400_000, ...account, shopIds: [shopId], phone: "+233244123456", name: "Kofi Asante" });
  await rememberShopAccounts([shopId], account, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const viewers = Array.from({ length: ${count} }, (_, index) => ({ id: "v-" + index, name: index === 1 ? ${JSON.stringify(LONG_NAME)} : "Efua Mensah " + index, phone: "+23327123456" + index, seesProfit: true, addedAt: 1, lastSeenAt: index ? Date.now() - 60_000 : null }));
  const staff = [{ userId: "u-2", name: "Esi Boateng", phone: "+233208765432", role: "salesperson", devices: [] }];
  window.__calls = [];
  window.__fail = null;
  const json = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, ...account, shopIds: [shopId] });
    if (path.startsWith("/v1/sync")) return json(404, { error: "not_found" });
    window.__calls.push(init.method + " " + path);
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (init.method === "POST" && window.__fail) return json(...window.__fail);
    if (path === "/v1/shops/" + shopId + "/staff") return json(200, staff);
    if (path === "/v1/devices") return json(200, [{ id: deviceId, name: "Tecno", lastSeenAt: Date.now(), revokedAt: null, users: [{ userId: "owner-1", userName: "Kofi Asante", role: "owner" }] }]);
    if (path === "/v1/viewers" && init.method === "GET") return json(200, viewers);
    if (path === "/v1/viewers") {
      const { name, phone, seesProfit } = JSON.parse(init.body);
      viewers.push({ id: "v-new", name, phone, seesProfit, addedAt: Date.now(), lastSeenAt: null });
      return json(201, { userId: "v-new" });
    }
    const [, id, what] = /^\\/v1\\/viewers\\/([^/]+)\\/(.+)$/.exec(path) ?? [];
    const viewer = viewers.find((one) => one.id === id);
    if (!viewer) return json(404, { error: "not_found" });
    if (what === "sees-profit") viewer.seesProfit = JSON.parse(init.body).seesProfit;
    if (what === "remove") viewers.splice(viewers.indexOf(viewer), 1);
    return json(204);
  });`;
const SEEDS = {
  owner: seedOf({}), many: seedOf({ count: 5 }), without: seedOf({ manages: false }), salesperson: seedOf({ role: "salesperson" })
};

const main = (app) => app.evaluate(`document.querySelector("main").innerText`);
const shows = async (app, words, what) => {
  try {
    await waitFor(async () => words.test(await main(app)), what);
  } catch (error) {
    throw new Error(`${error.message}; the page: ${await main(app)}`);
  }
};
const TITLE = `(document.querySelector("#settings-pane-staff") ?? document.querySelector("main h1"))?.textContent`;
const titled = (app, title) => waitFor(() => app.evaluate(`${TITLE} === ${JSON.stringify(title)}`), title);
const calls = (app, words) => app.evaluate(`window.__calls.filter((call) => new RegExp(${JSON.stringify(words)}).test(call))`);
const toggle = (app) => app.evaluate(`document.querySelector("#viewer-sees-profit").checked`);

async function fill(app, selector, text) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select?.(); return true; })()`), selector);
  await app.type(text);
}

async function openSettings(app, name, [width, height, folded]) {
  await app.open(name, width, height);
  if (width < 768) await app.openMenu();
  if (folded) await app.evaluate(`(() => { const button = document.querySelector("[data-side-nav] [aria-expanded=true]"); button?.click(); return true; })()`);
  await app.click("^Settings$");
}
async function openStaff(app, name, size) {
  await openSettings(app, name, size);
  await app.click("^Staff and devices");
  await titled(app, "Staff and devices");
  await shows(app, /Add a salesperson/, "the list");
}

// The page itself: nothing sticks out; on wide the list of Settings is beside it and its buttons are 48px or taller and
// at most 240px; two buttons of his page stand side by side or, in a narrow pane, under each other at the same left.
async function wellMade(app, size, where, { beside = true } = {}) {
  assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
  if (size[0] < 768) return;
  const page = await app.evaluate(`({
    list: document.querySelector("[data-settings-list] [aria-current]")?.textContent ?? "",
    buttons: [...document.querySelectorAll("[data-settings-pane] button")].filter((el) => el.offsetParent && !el.closest("[data-pin-field]") && !el.matches("[data-staff-row]")).map((el) => { const { width, height } = el.getBoundingClientRect(); return [el.textContent, Math.round(width), Math.round(height)]; })
  })`);
  if (beside) assert.match(page.list, /^Staff and devices/, `${where}: beside the list of Settings`);
  // 60: words on two lines make a button higher.
  for (const [words, width, height] of page.buttons) assert.ok(width <= 240 && height >= 48 && height <= 60, `${where}: ${words} ${width} x ${height}`);
  const rows = await app.evaluate(`[...document.querySelectorAll("[data-viewer-details] dd")].map((el) => Math.round(el.getBoundingClientRect().height))`);
  assert.ok(rows.every((height) => height < 32) || size[0] === 768, `${where}: each value on one line (${rows})`);
  if (rows.length) assert.ok(rows[0] < 32, `${where}: his role on one line`);
}

export async function ownerViewersAtSizes(sizes) {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const size of sizes) {
      const at = sizeName(size);
      const shot = (name, options) => picture(app, `owner-${name}-${at.replace(" ", "-")}`, options);
      await openStaff(app, "owner", size);
      assert.match(await main(app), /You\s+Owner · 024 412 3456\s+Efua Mensah 0\s+Owner \(view only\) · All shops\s+Esi Boateng/, `${at}: after the owner`);
      await wellMade(app, size, `${at} list`);
      await shot("list");

      // The form.
      await app.click("Add owner \\(view only\\)$");
      await titled(app, "Add owner (view only)");
      await wellMade(app, size, `${at} form`);
      assert.equal(await toggle(app), true, `${at}: the switch is on`);
      await fill(app, "main input[data-field-type=personName]", "Kwame Mensah");
      await fill(app, "main input[type=tel]", "0245556666");
      await fill(app, "main [data-pin-field] input", PIN);
      await waitFor(() => app.evaluate(`document.querySelector("[data-viewer-add]").disabled === false`), `${at}: the button`);
      await shot("form");
      await shot("form-end", { end: true });
      await app.evaluate(`(() => { window.__fail = [409, { error: "phone_in_use" }]; return true; })()`);
      await app.click("^Add owner \\(view only\\)$");
      await shows(app, /This phone number already has a StoreKeeper account\./, `${at}: the number is in use`);
      await wellMade(app, size, `${at} form with an error`);
      await app.evaluate(`(() => { window.__fail = null; return true; })()`);
      await app.evaluate(`(() => { const button = document.querySelector("[data-viewer-add]"); button.click(); button.click(); return true; })()`);
      await titled(app, "Staff and devices");
      await shows(app, /Kwame Mensah was added\./, `${at}: added`);
      assert.equal((await calls(app, "^POST /v1/viewers$")).length, 2, `${at}: the refused one and one more, not two`);

      // His page.
      await app.click("^Kwame Mensah, Owner");
      await titled(app, "Kwame Mensah");
      assert.match(await main(app), /Role\s+Owner \(view only\)\s+Phone number\s+024 555 6666\s+Shop\s+All shops\s+Phone\s+Not seen yet/, at);
      await wellMade(app, size, `${at} his page`);
      await shot("his-page");
      await app.evaluate(`(() => { window.__fail = [500, { error: "server_error" }]; return true; })()`);
      await app.evaluate(`document.querySelector("#viewer-sees-profit").click()`);
      await shows(app, /Could not reach the server\. Check your connection and try again\./, `${at}: the switch did not go over`);
      assert.equal(await toggle(app), true, at);
      await app.evaluate(`(() => { window.__fail = null; return true; })()`);
      for (const on of [false, true, false]) {
        await app.evaluate(`document.querySelector("#viewer-sees-profit").click()`);
        await waitFor(async () => (await toggle(app)) === on && await app.evaluate(`!document.querySelector("#viewer-sees-profit").disabled`), `${at}: the switch ${on ? "on" : "off"}`);
      }
      // Back and in again: the list was asked anew, and the switch is off.
      await app.click("^Back$");
      if (size[0] >= 768) await titled(app, "Staff and devices");
      await app.click("^Kwame Mensah, Owner");
      await titled(app, "Kwame Mensah");
      assert.equal(await toggle(app), false, at);

      await app.click("^Reset PIN$");
      await shows({ evaluate: () => app.evaluate("document.body.innerText") }, /Kwame will be signed out and must choose a new PIN\./, `${at}: Reset PIN`);
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${at} reset`);
      await shot("reset");
      await fill(app, "[data-pin-field] input", PIN);
      await app.evaluate(`document.querySelector("[data-staff-reset-confirm]").click()`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-staff-reset-confirm]")`), `${at}: reset`);
      assert.equal((await calls(app, "/v1/viewers/v-new/reset-pin$")).length, 1, at);

      await app.click("^Remove Kwame$");
      await waitFor(() => app.evaluate(`/Remove Kwame\\?\\s+They will no longer see your shops\\. Their phone will say that you removed them\\./.test(document.body.innerText)`), `${at}: the question`);
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${at} question`);
      await shot("remove");
      await app.click("^Remove$");
      await titled(app, "Staff and devices");
      await shows(app, /Kwame Mensah was removed\./, `${at}: removed`);
      assert.equal((await main(app)).match(/Kwame/g).length, 1, `${at}: only the notice names him`);

      // Five: no more can be added; a long name.
      await openStaff(app, "many", size);
      assert.doesNotMatch(await main(app), /Add owner/, `${at}: five`);
      await wellMade(app, size, `${at} five`);
      await app.click(`^${LONG_NAME}, Owner`);
      await titled(app, LONG_NAME);
      await wellMade(app, size, `${at} long name`);
      await shot("his-page-long");
      if (size[0] >= 768) {
        // Another section of the list leaves his page.
        await app.evaluate(`[...document.querySelectorAll("[data-settings-list] button")][0].click()`);
        await waitFor(() => app.evaluate(`!!document.querySelector("#settings-pane-shop")`), `${at}: the section Shop`);
      }

      // Nothing new without the right, and for a salesperson.
      await openStaff(app, "without", size);
      assert.doesNotMatch(await main(app), /view only/, `${at}: without the right`);
      assert.deepEqual(await calls(app, "viewers"), [], at);
      await openSettings(app, "salesperson", size);
      await shows(app, /Sign out/, `${at}: Settings of a salesperson`);
      assert.doesNotMatch(await app.evaluate("document.body.innerText"), /Staff and devices|view only/, `${at}: a salesperson`);
    }
  });
}
