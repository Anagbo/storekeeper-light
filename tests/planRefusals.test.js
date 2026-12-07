import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { addStaffFailure, planRefusalLine } from "../src/pos/staff.js";
import { ApiError, resetAuthMemory } from "../src/sync/auth.js";
import { planShopLimit } from "../src/sync/localRecordsQuestion.js";
import { knownLimit, planRefusalOf } from "../src/sync/planRefusal.js";
import { limit } from "../src/sync/role.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// Plan refusals (5 Dec 2026): Add a salesperson (84), Add a shop (86), Not sent (79) and the known shop
// limit of Keep as another shop (90). No Upgrade button or screen in this run.
const fixture = (name) => JSON.parse(readFileSync(`tests/fixtures/contract/auth/errors/${name}.json`, "utf8"));
const refusal = (name) => { const { status, response } = fixture(name); return new ApiError(status, response.error, response); };

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  await startShops();
});
afterEach(() => { resetAuthMemory(); setLiveQuery(null); });

test("plan refusals: the contract's 403 codes, nothing else", () => {
  assert.equal(planRefusalOf(refusal("not_in_plan")), "notInPlan");
  assert.equal(planRefusalOf(refusal("limit_reached")), "limitReached");
  for (const other of [new ApiError(403, "owner_only"), new ApiError(403, "forbidden"), new ApiError(500, ""), new Error("offline"), null]) {
    assert.equal(planRefusalOf(other), null);
  }
  assert.equal(addStaffFailure(refusal("not_in_plan")), "plan");
  assert.equal(addStaffFailure(refusal("limit_reached")), "plan");
  assert.equal(addStaffFailure(new ApiError(409, "phone_in_use")), "phoneInUse", "unchanged");
  assert.equal(addStaffFailure(new ApiError(500, "")), "failed", "unchanged");
});

test("84 and 86: the plan lines, {n} from the plan's limit", async () => {
  const known = (n) => async () => n;
  assert.equal(await planRefusalLine(refusal("limit_reached"), "max_salespersons", { known: known(3) }), "Your plan allows 3 salespersons. Contact StoreKeeper to add more.");
  assert.equal(await planRefusalLine(refusal("limit_reached"), "max_salespersons", { known: known(1) }), "Your plan allows 1 salesperson. Contact StoreKeeper to add more.");
  assert.equal(await planRefusalLine(refusal("limit_reached"), "max_shops", { known: known(2) }), "Your plan allows 2 shops. Contact StoreKeeper to add more.");
  assert.equal(await planRefusalLine(refusal("limit_reached"), "max_shops", { known: known(1) }), "Your plan allows 1 shop. Contact StoreKeeper to add more.");
  assert.equal(await planRefusalLine(refusal("limit_reached"), "max_shops", { known: known(null) }), "Your plan limit was reached. Contact StoreKeeper to add more.");
  for (const name of ["max_salespersons", "max_shops"]) {
    assert.equal(await planRefusalLine(refusal("not_in_plan"), name, { known: known(5) }), "Your plan does not include this.");
  }
  assert.equal(await planRefusalLine(new ApiError(500, ""), "max_shops", { known: known(5) }), "");
});

test("84 and 86: the limit is the one the phone keeps; with none, one refresh asks for it", async () => {
  const shopId = (await startShops()).id;
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: [], limits: { max_salespersons: 2 }, planId: "basic" }, { replace: true });
  let refreshed = 0;
  assert.equal(await knownLimit("max_salespersons", { refreshSession: async () => { refreshed += 1; } }), 2);
  assert.equal(refreshed, 0, "known: no refresh");
  assert.equal(await knownLimit("max_shops", { refreshSession: async () => { refreshed += 1; throw new Error("offline"); } }), null);
  assert.equal(refreshed, 1, "unknown: one refresh, offline is fine");
});

test("90: Keep as another shop reads the kept max_shops when the sign-in reply has none", async () => {
  await rememberShopAccounts(["server-shop"], { userId: "u-1", role: "owner", capabilities: [], limits: { max_shops: 2 }, planId: "basic" }, { replace: true });
  assert.equal(planShopLimit({ limits: { max_shops: 4 } }, "server-shop"), 4, "the reply's first");
  assert.equal(planShopLimit({ limits: {} }, "server-shop"), 2, "then the kept one");
  assert.equal(planShopLimit(null, "server-shop"), 2, "after a reload");
  assert.equal(planShopLimit(null, "other-shop"), null, "none known");
  assert.equal(limit("max_shops"), null, "the open local-only shop has no limits itself");
});

async function settle(view, rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

test("79: not_in_plan and limit_reached have their own line, Try again and no server code", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const app = await loadJsx("tests/helpers/notSentEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await app.startShops();
  let value;
  setLiveQuery((_deps, query) => { query().then((next) => { value = next; }); return value; });
  assert.equal(app.notSentReason({ reason: "not_in_plan", table: "transactions" }), "notInPlan");
  assert.equal(app.notSentReason({ reason: "limit_reached", table: "products" }), "limitReached");
  const lines = {
    not_in_plan: "Your plan does not include this record, so it was not sent.",
    limit_reached: "Your plan limit was reached, so this was not sent."
  };
  for (const reason of Object.keys(lines)) {
    const sale = await app.recordCashSale({ amountPesewas: 4500, cashReceivedPesewas: 4500 });
    const database = app.currentShopDatabase();
    await database.outbox.clear();
    await database.syncRejected.add({ recordId: sale.id, table: "transactions", reason, at: Date.now() });
  }
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const shown = [...walk(view.tree)].filter((node) => node.props?.["data-not-sent-card"] !== undefined);
  assert.equal(shown.length, 2);
  for (const line of Object.values(lines)) assert.ok(shown.some((card) => textOf(card).includes(line)), line);
  for (const card of shown) {
    // A2: every refusal has Try again (the plan may have changed since).
    assert.deepEqual([...walk(card)].filter((node) => node.type === "button").map((node) => textOf(node)), ["Try again"]);
    assert.doesNotMatch(textOf(card), /not_in_plan|limit_reached|Upgrade/);
  }
});
