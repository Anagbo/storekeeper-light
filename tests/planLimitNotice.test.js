import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Plan limit notice (wiring 84 and 86, 5 Dec 2026): amber, before the form, the fields and the primary
// button off. Shown when the known limit is reached, or after the server's limit_reached.
const TITLE = "You have reached your plan’s limit.";
let app;
let routes;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/planNoticeEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  routes = {};
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => JSON.stringify(reply) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
});

async function signedInOwner(limits) {
  const shopId = app.currentShopId();
  const plan = { userId: "me", role: "owner", capabilities: ["manage_shops", "manage_staff"], limits, planId: "basic" };
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, shopIds: [shopId], phone: "+233244123456", ...plan });
  await app.rememberShopAccounts([shopId], plan, { replace: true });
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, shopIds: [shopId], ...plan }];
  return shopId;
}

function staff(shopId, count) {
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, Array.from({ length: count }, (_, index) => ({ userId: `s-${index}`, role: "salesperson", name: `Kofi ${index}`, phone: "+233244000000" }))];
}

const nodes = (view) => [...walk(view.tree)];
const find = (view, attribute) => nodes(view).find((node) => node.props?.[attribute] !== undefined && typeof node.type === "string");
const notice = (view) => find(view, "data-plan-limit-notice");
const noticeLines = (view) => [...walk(notice(view))].filter((node) => node.type === "p").map(textOf);
const fields = (view) => find(view, "data-plan-fields");
const submitButton = (view) => nodes(view).find((node) => node.type === "button" && node.props.type === "submit");

async function settle(view, rounds = 6) {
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

function assertReached(view, line) {
  assert.deepEqual(noticeLines(view), [TITLE, line]);
  const order = nodes(view);
  assert.ok(order.indexOf(notice(view)) < order.findIndex((node) => node.type === "form"), "before the form");
  assert.equal(fields(view).props.disabled, true, "the fields are off");
  assert.equal(submitButton(view).props.disabled, true);
  assert.equal(submitButton(view).props["aria-describedby"], notice(view).props.id, "the notice is the reason");
  assert.doesNotMatch(textOf(view.tree), /Upgrade/);
  assert.equal(find(view, "data-field-reason"), undefined);
}

function assertOpen(view) {
  assert.equal(notice(view), undefined);
  assert.equal(fields(view).props.disabled, false);
}

const shopView = (props = {}) => render({ type: app.AddShop, props: { onBack() {}, ...props } });
const staffView = () => render({ type: app.AddSalesperson, props: { onBack() {}, onReturnTo() {} } });
const type = (view, match, value) => { nodes(view).find(match).props.onChange({ target: { value } }); view.rerender(); };

test("86: the known shop limit reached shows the notice before any press (singular)", async () => {
  await signedInOwner({ max_shops: 1 });
  const view = shopView();
  await until(view, () => notice(view), "the notice");
  assertReached(view, "Your plan allows 1 shop. Contact StoreKeeper to add more.");
});

test("86: under the limit there is no notice and the form works; the server’s limit_reached then shows it", async () => {
  await signedInOwner({ max_shops: 3 });
  const view = shopView({ addAndOpen: async () => { throw new app.ApiError(403, "limit_reached", { error: "limit_reached" }); } });
  await settle(view);
  assertOpen(view);
  type(view, (node) => node.type === "input", "Adum shop");
  assert.equal(submitButton(view).props.disabled, false);
  nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await until(view, () => notice(view), "the notice after the refusal");
  assertReached(view, "Your plan allows 3 shops. Contact StoreKeeper to add more.");
});

test("86: a refusal with no known limit says so", async () => {
  await signedInOwner({});
  const view = shopView({ addAndOpen: async () => { throw new app.ApiError(403, "limit_reached", { error: "limit_reached" }); } });
  await settle(view);
  assertOpen(view);
  type(view, (node) => node.type === "input", "Adum shop");
  nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await until(view, () => notice(view), "the notice");
  assertReached(view, "Your plan limit was reached. Contact StoreKeeper to add more.");
});

for (const [max, line] of [[1, "Your plan allows 1 salesperson. Contact StoreKeeper to add more."], [2, "Your plan allows 2 salespersons. Contact StoreKeeper to add more."]]) {
  test(`84: ${max} of ${max} salespersons shows the notice before the form`, async () => {
    const shopId = await signedInOwner({ max_salespersons: max });
    staff(shopId, max);
    const view = staffView();
    await until(view, () => notice(view), "the notice");
    assertReached(view, line);
  });
}

test("84: under the limit there is no notice; the server’s limit_reached then shows it", async () => {
  const shopId = await signedInOwner({ max_salespersons: 2 });
  staff(shopId, 1);
  let refused = 0;
  routes[`POST /v1/shops/${shopId}/staff`] = () => { refused += 1; return [403, { error: "limit_reached" }]; };
  const view = staffView();
  await settle(view);
  assertOpen(view);
  type(view, (node) => node.type === "input" && node.props.maxLength === 100, "Esi");
  type(view, (node) => node.type?.name === "PhoneInput" || node.props?.type === "tel", "0244999888");
  type(view, (node) => node.type === "input" && node.props.inputMode === "numeric" && node.props.maxLength === 6, "305718");
  assert.equal(submitButton(view).props.disabled, false);
  nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await until(view, () => notice(view), "the notice after the refusal");
  assert.equal(refused, 1);
  assertReached(view, "Your plan allows 2 salespersons. Contact StoreKeeper to add more.");
});
