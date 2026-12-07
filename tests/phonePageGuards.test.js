import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// B4: the line under "Shared phone" on 89.
let app;
let shopId;
let routes;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellerOwnerEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  routes = {};
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => (reply == null ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
});
const views = [];
afterEach(() => { for (const view of views.splice(0)) view.unmount?.(); });

async function signedIn(role, extra = {}) {
  shopId = app.currentShopId();
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], phone: "+233244123456", ...extra });
  await app.rememberShopAccounts([shopId], { userId: "me", role, ...extra }, { replace: true });
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], ...extra }];
}

async function until(view, check, what) {
  const end = Date.now() + 10_000;
  while (!check()) {
    assert.ok(Date.now() < end, `${what}: ${textOf(view.tree)}`);
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
    view.rerender();
  }
}

const nodes = (view) => [...walk(view.tree)];

const seenLine = (view) => textOf(nodes(view).find((node) => node.type === "p" && node.props["data-phone-seen"] !== undefined));
function open89(staffPhone) {
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: { id: "d-2", title: "Kofi’s phone", lastSeenAt: Date.now(), ...staffPhone } }, onBack() {}, onNavigate() {} } });
  views.push(view);
  return view;
}

for (const [what, staffPhone, line] of [
  ["names the account signed in on a shared phone", { shared: true, signedInName: "kofi" }, /^Last signed in: Kofi · Last seen today, \d\d:\d\d$/],
  ["says You for the owner’s own account", { shared: true, signedInName: "Ama", signedInOwner: true }, /^Last signed in: You · Last seen today, \d\d:\d\d$/],
  ["names nobody when nobody is signed in", { shared: true, signedInName: "" }, /^Last seen today, \d\d:\d\d$/],
  ["a phone that is not shared keeps its line", { shared: false, signedInName: "kofi" }, /^Last seen today, \d\d:\d\d$/],
  ["a blocked shared phone says Blocked, as its row does", { shared: true, signedInName: "kofi", blocked: true }, /^Last signed in: Kofi · Blocked$/]
]) {
  test(`89: ${what}`, async () => {
    await signedIn("owner");
    assert.match(seenLine(open89(staffPhone)), line);
  });
}
