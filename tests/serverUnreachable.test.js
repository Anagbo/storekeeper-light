import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// "No internet" and "can’t reach StoreKeeper" are different: the browser offline keeps the "Connect to the
// internet to ..." sentences; the browser online with a request that got no answer says the server is
// unreachable (soft grey tile, Try again); a 4xx or 5xx answer keeps its own message.
const UNREACHABLE = "Can’t reach StoreKeeper right now. Try again in a moment.";
const PHONE = { id: "d-2", title: "Kofi’s phone", lastSeenAt: Date.now() - 60_000 };
let app;
let shopId;
let routes;
let calls;
let down;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellerOwnerEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  routes = {};
  calls = [];
  down = false;
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    if (down && path !== "/v1/auth/refresh") throw new TypeError("Failed to fetch");
    if (path !== "/v1/auth/refresh") calls.push(`${init.method} ${path}`);
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => (reply == null ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
  shopId = app.currentShopId();
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role: "owner", shopIds: [shopId], phone: "+233244123456" });
  await app.rememberShopAccounts([shopId], { userId: "me", role: "owner" }, { replace: true });
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role: "owner", shopIds: [shopId] }];
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, [{ userId: "u-2", name: "kofi", phone: "+233208765432", role: "salesperson", devices: [] }]];
  routes["GET /v1/devices"] = () => [200, []];
  routes[`GET /v1/shops/${shopId}/devices/d-2/sellers`] = () => [200, { deviceId: "d-2", shopId, shared: false, sellers: [] }];
});
afterEach(() => setOnline(true));

function setOnline(online) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => online });
}

async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}
async function until(view, check, what) {
  const end = Date.now() + 10_000;
  while (!check()) {
    assert.ok(Date.now() < end, `${what}: ${textOf(view.tree)}`);
    await settle(view, 2);
  }
}
const nodes = (view) => [...walk(view.tree)];
const has = (view, text) => textOf(view.tree).includes(text);
const tryAgain = (view) => nodes(view).find((node) => node.type === "button" && node.props["data-server-try-again"] !== undefined);
const render82 = () => render({ type: app.StaffAndDevices, props: { onBack() {}, onNavigate() {} } });
const render89 = (onReturnTo = () => {}) => render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {}, onReturnTo } });
const render83 = (onReturnTo = () => {}) => render({ type: app.StaffMember, props: { params: { staffMember: { userId: "u-2", name: "kofi", phone: "+233208765432", devices: [] } }, onBack() {}, onReturnTo } });

test("82: the browser offline keeps the Connect to the internet sentence, with no Try again", async () => {
  setOnline(false);
  const view = render82();
  await settle(view);
  assert.ok(has(view, "Connect to the internet to see your staff."));
  assert.equal(has(view, UNREACHABLE), false);
  assert.equal(tryAgain(view), undefined);
  assert.deepEqual(calls, []);
});

test("82: online but the server does not answer says it is unreachable; Try again recovers", async () => {
  down = true;
  const view = render82();
  await until(view, () => has(view, UNREACHABLE), "unreachable tile");
  assert.equal(has(view, "Connect to the internet"), false);
  assert.ok(tryAgain(view), "Try again button");
  assert.equal(textOf(tryAgain(view)), "Try again");
  down = false;
  tryAgain(view).props.onClick();
  await until(view, () => has(view, "Kofi") && !has(view, UNREACHABLE), "list after Try again");
});

test("82: a 403 and a 500 answer keep their own message, never unreachable", async () => {
  for (const [status, error] of [[403, "forbidden"], [500, "failed"]]) {
    routes[`GET /v1/shops/${shopId}/staff`] = () => [status, { error }];
    const view = render82();
    await until(view, () => has(view, t("staff.loadFailed")), `${status}: own message`);
    assert.equal(has(view, UNREACHABLE), false, `${status}: not unreachable`);
    assert.equal(has(view, "Connect to the internet"), false);
  }
});

test("89: offline keeps its sentence; online with no answer is the unreachable tile and Try again recovers", async () => {
  setOnline(false);
  const offline = render89();
  await settle(offline);
  assert.ok(has(offline, "Connect to the internet to change this phone."));
  assert.equal(has(offline, UNREACHABLE), false);

  setOnline(true);
  down = true;
  const view = render89();
  await until(view, () => has(view, UNREACHABLE), "89 unreachable");
  assert.equal(has(view, "Connect to the internet"), false);
  down = false;
  tryAgain(view).props.onClick();
  await until(view, () => nodes(view).some((node) => node.type === "input" && node.props.role === "switch"), "89 loaded");
});

test("89 Remove this phone: no answer while online says unreachable; 403 and 500 keep their own line", async () => {
  const open = async (reply, noAnswer = false) => {
    const view = render89();
    await until(view, () => nodes(view).some((node) => node.props?.["data-phone-remove-open"] !== undefined), "89 ready");
    routes["POST /v1/devices/d-2/remove"] = reply;
    nodes(view).find((node) => node.props?.["data-phone-remove-open"] !== undefined).props.onClick();
    view.rerender();
    down = noAnswer;
    nodes(view).find((node) => node.props?.["data-phone-remove-confirm"] !== undefined).props.onClick();
    return { view };
  };
  const first = await open(() => [204, null], true);
  await until(first.view, () => has(first.view, UNREACHABLE), "no answer");
  assert.equal(has(first.view, "Connect to the internet"), false);
  down = false;
  for (const [status, error, line] of [[403, "forbidden", t("sharedPhone.removePhoneFailed")], [500, "failed", t("sharedPhone.removePhoneFailed")]]) {
    const { view } = await open(() => [status, { error }]);
    await until(view, () => has(view, line), `${status}`);
    assert.equal(has(view, UNREACHABLE), false, `${status}: not unreachable`);
  }
});

test("83 Remove: no answer while online is the unreachable tile and Try again repeats it; offline keeps the sentence", async () => {
  const returned = [];
  const view = render83((...args) => returned.push(args));
  await settle(view);
  const removeOpen = () => nodes(view).find((node) => node.props?.["data-staff-remove"] !== undefined);
  removeOpen().props.onClick();
  view.rerender();
  down = true;
  nodes(view).find((node) => node.props?.["data-staff-remove-confirm"] !== undefined).props.onClick();
  await until(view, () => has(view, UNREACHABLE), "83 unreachable");
  assert.equal(has(view, "Connect to the internet"), false);
  down = false;
  routes[`POST /v1/shops/${shopId}/staff/u-2/remove`] = () => [204, null];
  tryAgain(view).props.onClick();
  await until(view, () => returned.length === 1, "removed after Try again");
  assert.deepEqual(returned[0], ["StaffAndDevices", { staffNotice: t("staff.removed", { name: "Kofi" }), staffAdded: false }]);

  setOnline(false);
  const offline = render83();
  await settle(offline);
  assert.ok(has(offline, "Connect to the internet to remove Kofi."));
  assert.equal(has(offline, UNREACHABLE), false);
});

test("83 Remove: a 403, 409 and 500 answer keep their own message", async () => {
  for (const status of [403, 409, 500]) {
    const view = render83();
    await settle(view);
    nodes(view).find((node) => node.props?.["data-staff-remove"] !== undefined).props.onClick();
    view.rerender();
    routes[`POST /v1/shops/${shopId}/staff/u-2/remove`] = () => [status, { error: "failed" }];
    nodes(view).find((node) => node.props?.["data-staff-remove-confirm"] !== undefined).props.onClick();
    await until(view, () => has(view, t("staff.removeFailed", { name: "Kofi" })), `${status}`);
    assert.equal(has(view, UNREACHABLE), false, `${status}: not unreachable`);
  }
});

// Real browser: the server is "stopped" by pointing the app at a closed port; the browser stays online.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const seeds = {
  down: `
  const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://127.0.0.1:1");`
};

test("82 in the browser with the server stopped: the unreachable tile and Try again at 360 and 1280px", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (page) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await page.open("down", width, height);
      if (width < 768) await page.click("^Open menu$|^Menu$");
      await page.click("^Settings$");
      await page.click("^Staff and devices");
      await waitFor(() => page.evaluate(`/Can’t reach StoreKeeper right now\\. Try again in a moment\\./.test(document.querySelector("main")?.innerText ?? "")`), `${width}: unreachable tile`);
      const text = await page.evaluate(`document.querySelector("main").innerText`);
      assert.doesNotMatch(text, /Connect to the internet/, `${width}: not the internet sentence`);
      const button = await page.evaluate(`(() => {
        const button = document.querySelector("[data-server-try-again]");
        const notice = document.querySelector('main [role="alert"]');
        if (!button || !notice) return null;
        const { height, width } = button.getBoundingClientRect();
        return { height, width, container: notice.getBoundingClientRect().width, text: button.textContent.trim() };
      })()`);
      assert.ok(button, `${width}: Try again`);
      assert.equal(button.text, "Try again");
      assert.ok(button.height >= 48, `${width}: 48px target`);
      if (width < 768) assert.ok(Math.abs(button.width - button.container) <= 1, `${width}: Try again fills the notice`);
      else assert.ok(button.width <= 240.5, `${width}: wide Try again is ${button.width}px`);
      const measured = await page.measure();
      assert.ok(measured.scrollWidth <= measured.innerWidth, `${width}: no sideways scroll`);
    }
  });
});
