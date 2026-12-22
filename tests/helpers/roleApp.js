// Salesperson limits: the real PosApp on a fresh shop, opened as the owner or as a salesperson.
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openPosApp } from "./posAppHarness.js";
import { loadJsx, setLiveQuery, textOf, walk } from "./renderJsx.js";

const ENTRY = "tests/helpers/roleAppEntry.js";
const ENV = {};

// Screens read the real database: each query runs once, and again after reloadQueries().
let answers = new Map();
export const reloadQueries = () => { answers = new Map(); };
function liveQueries() {
  reloadQueries();
  setLiveQuery((deps, query) => {
    const key = `${query}|${JSON.stringify(deps)}`;
    const cache = answers;
    if (!cache.has(key)) {
      cache.set(key, undefined);
      Promise.resolve(query()).then((value) => cache.set(key, value), () => {});
    }
    return cache.get(key);
  });
}

export const loadRoleApp = (env = ENV) => loadJsx(ENTRY, env);

// A fresh shop, set up by its owner (nobody signed in yet). env: a build with a feature flag on; the same env must
// then be passed to openAs, because each env is its own copy of the app's modules.
export async function freshShop({ env = ENV } = {}) {
  const m = await loadRoleApp(env);
  await m.shops.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== m.appDb.name) await Dexie.delete(name);
  for (const table of m.appDb.tables) await table.clear();
  m.resetAuthMemory();
  const { id } = await m.shops.startShops();
  await m.preferences.setPreference("posSetupCompleted", true);
  return { m, shopId: id };
}

export async function becomeRole(m, shopId, role) {
  await m.rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });
}

// A salesperson's account with every right, for a shared phone: can() lets everything through, so only who
// is chosen on 87 decides. (An owner session never uses the seller list: rules_global.owner_lock point 7.)
const ALL_CAPABILITIES = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
export async function becomeSellerWithEveryRight(m, shopId) {
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson", capabilities: ALL_CAPABILITIES, limits: {}, planId: "test" }, { replace: true });
}

// role null: nobody ever signed in to the shop (never connected).
export async function openAs(m, shopId, role, options = {}) {
  if (role === "sellerWithEveryRight") await becomeSellerWithEveryRight(m, shopId);
  else if (role) await becomeRole(m, shopId, role);
  liveQueries();
  return openPosApp({ env: ENV, entry: ENTRY, ...options });
}

// Opens a screen the way any button does: the page's own onNavigate.
export async function goTo(app, route, params) {
  // Not the sidebar or the bottom bar: they do not pass the params on.
  const node = [...walk(app.view.tree)].find((entry) => typeof entry.props?.onNavigate === "function" && !/Nav$|^SideRow$/.test(entry.type?.name ?? ""));
  assert.ok(node, `a screen with onNavigate on ${app.route}`);
  reloadQueries();
  node.props.onNavigate(route, params);
  return app.settle();
}

export function has(app, label) {
  return [...walk(app.view.tree)].some((node) => node.type === "button" && (label instanceof RegExp ? label.test(textOf(node).trim()) || label.test(node.props?.["aria-label"] ?? "") : textOf(node).trim() === label || node.props?.["aria-label"] === label));
}

// The save is refused as a promise and nothing is written: no record, nothing waiting to be sent.
export async function refusesSave(m, save, name = "") {
  const dump = async () => Object.fromEntries(await Promise.all(m.db.tables.filter((table) => table.name !== "meta").map(async (table) => [table.name, await table.toArray()])));
  const before = await dump();
  await assert.rejects(save, { name: "OwnerOnlyError" }, name);
  assert.deepEqual(await dump(), before, `${name}: nothing written`);
}
