import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { OWNER_ONLY_ROUTES, ROUTE_CAPABILITIES, rowsFor, screenAllowed } from "../src/pos/ownerRoutes.js";
import { POS_ROUTES } from "../src/pos/routes.js";
import { login, logout, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { CAPABILITIES, SALESPERSON_CAPABILITIES, VIEWER_CAPABILITIES } from "../src/sync/capabilities.js";
import { can, isOwner, limit, planFor } from "../src/sync/role.js";

// Capabilities and limits (docs/handoff/contract/capabilities.json): the server decides, the app asks.
const contract = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const ALL = contract.capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));

let shopId;

function replyWith(role, extra = {}) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds: [shopId], ...extra })
  }));
}

async function signInAs(role, extra) {
  replyWith(role, extra);
  await login({ phone: "0244123456", pin: "482913" });
}

async function restart() {
  await closeShop();
  resetAuthMemory();
  await startShops();
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
});
afterEach(() => resetAuthMemory());

test("capabilities: the app's lists are the contract's", () => {
  assert.deepEqual([...CAPABILITIES], contract.capabilities);
  assert.equal(contract.roles.owner, "all");
  assert.deepEqual([...SALESPERSON_CAPABILITIES], contract.roles.salesperson);
  // The two looks and the two price level names: the owner's only. The invoice: the owner's and the salesperson's.
  // A return (2.5.0): both may record one, only the owner may undo one, the viewer neither.
  assert.deepEqual(CAPABILITIES.slice(-11), ["choose_palette", "choose_export_look", "invoices", "manage_price_levels", "change_sale_price_level", "view_all_shops", "view_changes", "manage_viewers", "upload_stock", "record_returns", "undo_returns"]);
  assert.equal(SALESPERSON_CAPABILITIES.includes("record_returns"), true);
  for (const name of ["choose_palette", "choose_export_look", "manage_price_levels", "change_sale_price_level", "view_all_shops", "view_changes", "manage_viewers", "upload_stock", "undo_returns"]) {
    assert.equal(SALESPERSON_CAPABILITIES.includes(name), false, name);
  }
  // The owner who may only look (rules_global.view_only_owner point 3): nine looking rights, nothing that changes data.
  assert.deepEqual([...VIEWER_CAPABILITIES], contract.roles.viewer);
  assert.deepEqual([...VIEWER_CAPABILITIES], ["view_today", "view_today_spent", "view_owed", "view_items", "view_suppliers", "view_reports", "view_profit", "view_all_shops", "view_changes"]);
  assert.equal(SALESPERSON_CAPABILITIES.includes("invoices"), true);
});

test("capabilities: every name the app asks for is in capabilities.json", () => {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : /\.jsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
  const asked = new Set();
  for (const file of files("src")) {
    const source = readFileSync(file, "utf8");
    for (const [, name] of source.matchAll(/\b(?:can|useCan)\(\s*"([^"]*)"/g)) asked.add(name);
    for (const [, args] of source.matchAll(/\bassertCan\(([^)]*)\)/g)) for (const [, name] of args.matchAll(/"([^"]*)"/g)) asked.add(name);
  }
  for (const name of Object.values(ROUTE_CAPABILITIES)) asked.add(name);
  assert.ok(asked.size >= 15, `found ${asked.size} names`);
  const unknown = [...asked].filter((name) => !ALL.includes(name));
  assert.deepEqual(unknown, []);
});

test("capabilities: owner and salesperson matrix, every route and Menu row", () => {
  const owner = planFor({ auth: { state: "signedIn", role: "owner", shopIds: ["s"] }, shopId: "s", account: null });
  const salesperson = planFor({ auth: { state: "signedIn", role: "salesperson", shopIds: ["s"] }, shopId: "s", account: null });
  const allowedBy = (plan) => (name) => plan.capabilities.includes(name);
  const ownerOnly = new Set(Object.values(OWNER_ONLY_ROUTES).flat());
  for (const route of Object.values(POS_ROUTES)) {
    assert.equal(screenAllowed({ current: route }, allowedBy(owner)), true, `owner: ${route}`);
    assert.equal(screenAllowed({ current: route }, allowedBy(salesperson)), !ownerOnly.has(route), `salesperson: ${route}`);
  }
  assert.equal(screenAllowed({ current: "WhoOwesYou", params: { manualDebt: true } }, allowedBy(salesperson)), false, "manual debt step");
  const rows = ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MyItems", "SettingsProfitTools"].map((route) => ({ route }));
  assert.deepEqual(rowsFor(rows, allowedBy(owner)).map(({ route }) => route), rows.map(({ route }) => route));
  assert.deepEqual(rowsFor(rows, allowedBy(salesperson)).map(({ route }) => route), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyItems", "SettingsProfitTools"]);
  // The everyone-routes are gated too: a plan without them hides them.
  const noToday = { capabilities: allBut("view_today", "view_owed", "view_items", "receive_stock") };
  for (const route of ["TodaysTransactions", "PeopleWhoOweYou", "DebtorDetail", "MyItems", "StockArrived"]) {
    assert.equal(screenAllowed({ current: route }, allowedBy(noToday)), false, route);
  }
  for (const route of ["Home", "SettingsProfitTools"]) {
    assert.equal(screenAllowed({ current: route }, allowedBy({ capabilities: [] })), true, `never gated: ${route}`);
  }
  // Selling and collecting are gated since the owner who may only look (30 Dec 2026).
  const viewer = planFor({ auth: { state: "signedIn", role: "viewer", shopIds: ["s"] }, shopId: "s", account: null });
  const looks = Object.values(POS_ROUTES).filter((route) => screenAllowed({ current: route }, allowedBy(viewer)));
  for (const route of ["Sell", "SellWithItems", "HowManyItem", "ReviewAndPay", "SplitPayment", "WhoOwesYou", "NewPerson", "WhenWillTheyPay", "ALittleAtATime", "CollectPayment", "CollectPayPart", "Customers", "StockArrived", "SpentMoney", "UploadStock"]) {
    assert.equal(looks.includes(route), false, `viewer: ${route}`);
  }
  for (const route of ["Home", "MyItems", "PeopleWhoOweYou", "DebtorDetail", "MyMoney", "MoreDetails", "TodaysTransactions", "YouOweSuppliers", "ItemDeliveries", "SettingsProfitTools", "SignIn"]) {
    assert.equal(looks.includes(route), true, `viewer: ${route}`);
  }
  assert.equal(screenAllowed({ current: "SplitPayment", params: { debtId: "d" } }, (name) => name === "sell"), false, "the parts of a collection");
});

test("capabilities: a phone that never signed in has all 33 and no limits", () => {
  assert.equal(ALL.length, 33);
  for (const name of ALL) assert.equal(can(name), true, name);
  assert.equal(limit("max_shops"), null);
  assert.equal(limit("max_salespersons"), null);
});

test("capabilities: an unknown name is a no, for everyone", async () => {
  for (const name of ["admin", "", "VIEW_REPORTS", "record_small_expenses", undefined]) assert.equal(can(name), false, String(name));
  await signInAs("owner", { capabilities: [...ALL, "something_new"] });
  assert.equal(can("something_new"), false);
  assert.equal(can("sell"), true);
});

test("capabilities: an old stored role with no list works from the role", async () => {
  await rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson" }, { replace: true });
  for (const name of ALL) assert.equal(can(name), contract.roles.salesperson.includes(name), `salesperson: ${name}`);
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  for (const name of ALL) assert.equal(can(name), true, `owner: ${name}`);
  await rememberShopAccounts([shopId], { userId: "u-1", role: null }, { replace: true });
  assert.equal(can("view_reports"), false, "unknown role counts as salesperson");
  assert.equal(can("sell"), true);
  // An older signed-in reply (no capabilities) too.
  await signInAs("salesperson");
  assert.equal(can("receive_stock"), true);
  assert.equal(can("count_stock"), false);
});

test("capabilities: the reply's list, limits and planId decide, not the role", async () => {
  await signInAs("owner", { capabilities: allBut("view_reports", "manage_shops"), limits: { max_shops: 1, max_salespersons: 2 }, planId: "basic" });
  assert.equal(isOwner(), true, "still the owner");
  assert.equal(can("view_reports"), false);
  assert.equal(can("manage_shops"), false);
  assert.equal(can("view_profit"), true);
  assert.equal(limit("max_shops"), 1);
  assert.equal(limit("max_salespersons"), 2);
  assert.equal(limit("history_days"), null, "a missing limit is no limit");
  const stored = await appDb.meta.get("auth");
  assert.equal(stored.planId, "basic");
});

test("capabilities: the phone keeps its last capabilities through sign-out and restart", async () => {
  await signInAs("owner", { capabilities: allBut("view_reports"), limits: { max_shops: 1 }, planId: "basic" });
  await restart();
  assert.equal(can("view_reports"), false, "restarted while signed in");
  await logout();
  assert.equal(can("view_reports"), false, "signed out");
  assert.equal(can("edit_items"), true);
  assert.equal(limit("max_shops"), 1);
  await restart();
  assert.equal(can("view_reports"), false, "restarted while signed out");
  assert.equal(limit("max_shops"), 1);
});

test("capabilities: a refresh brings the plan up to date; the next sign-in replaces it", async () => {
  await signInAs("owner", { capabilities: allBut("view_reports"), limits: { max_shops: 1 }, planId: "basic" });
  replyWith("owner", { capabilities: ALL, limits: {}, planId: "pilot" });
  await refresh();
  assert.equal(can("view_reports"), true);
  await logout();
  assert.equal(can("view_reports"), true, "the refreshed plan is kept after sign-out");
  assert.equal(limit("max_shops"), null);
  await signInAs("salesperson", { capabilities: contract.roles.salesperson, limits: { max_shops: 1 }, planId: "pilot" });
  await logout();
  assert.equal(can("view_reports"), false);
  assert.equal(can("sell"), true);
});
