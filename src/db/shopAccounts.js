// Identity (owner decision, 2 Dec 2026): who last signed in to each shop on this phone, { userId, role }.
// Kept through sign-out and restart, and replaced only by the next sign-in to that shop. Stored on the
// device (appDb.meta "shopAccounts", keyed by shop id) so it can be written in one step with the session,
// before a joined shop is on the phone. Never synced. A shop with no entry was never signed in.
// The copy in memory is read before the first render (openShop), so a save and a screen read it at once.
import Dexie from "dexie";
import { appDb } from "./appDb.js";

const ACCOUNTS_KEY = "shopAccounts";
const AUTH_KEY = "auth";
// Device setting (appDb.settings): the shops a session has named (src/sync/connection.js).
export const CONNECTED_SHOPS_KEY = "connectedShopIds";

let accounts = {};
const listeners = new Set();

// A session is saved inside a transaction on appDb.meta (src/sync/auth.js), and the listeners read
// other tables: they run outside it, or Dexie refuses their reads.
function setAccounts(next) {
  accounts = next;
  Dexie.ignoreTransaction(() => {
    for (const listener of [...listeners]) listener();
  });
}

// { userId, role } or null (never signed in). role is null when it is not known. A reply that sent them
// also left capabilities, limits, planCapabilities and planId (src/sync/capabilities.js).
export function shopAccount(shopId) {
  return (shopId && accounts[shopId]) || null;
}

// Every account kept with this phone number (international form), one per shop; [] when there is none.
export function accountsWithPhone(phone) {
  return phone ? Object.values(accounts).filter((account) => account?.phone === phone) : [];
}

export function subscribeShopAccounts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Reads the stored accounts. A phone that signed in before they were kept gets them from its stored
// session; a shop that was connected but is now signed out has an unknown role (until a sign-in).
export async function loadShopAccounts() {
  const [stored, auth, connected] = await Promise.all([
    appDb.meta.get(ACCOUNTS_KEY), appDb.meta.get(AUTH_KEY), appDb.settings.get(CONNECTED_SHOPS_KEY)
  ]);
  const next = { ...(stored?.shops ?? {}) };
  if (auth?.refreshToken) {
    const plan = Array.isArray(auth.capabilities) ? { capabilities: auth.capabilities, limits: auth.limits ?? {}, planCapabilities: auth.planCapabilities ?? null, planId: auth.planId ?? null } : {};
    for (const id of auth.shopIds ?? []) next[id] ??= { userId: auth.userId ?? null, role: auth.role ?? null, ...plan };
  }
  for (const id of Array.isArray(connected?.value) ? connected.value : []) next[id] ??= { userId: null, role: null };
  setAccounts(next);
}

// A session names these shops. A sign-in (replace) overwrites what was kept; a refresh only fills a gap,
// and brings the plan part (capabilities, limits, planCapabilities, planId) up to date for the same person.
// A sign-in also keeps the phone number it was made with (international form, not secret; never a PIN or
// a token): a salesperson re-added after a server reset is known by it (src/sync/readdedAccount.js). An
// account kept before numbers were kept has none.
export async function rememberShopAccounts(shopIds, account, { replace = false } = {}) {
  const { userId, role, phone, ...plan } = account;
  const next = await appDb.transaction("rw", appDb.meta, async () => {
    const shops = { ...((await appDb.meta.get(ACCOUNTS_KEY))?.shops ?? {}) };
    for (const id of shopIds) {
      if (replace || !shops[id]) shops[id] = { userId, role, ...plan, ...(typeof phone === "string" && phone && { phone }) };
      else if (shops[id].userId === userId) {
        if (Array.isArray(plan.capabilities)) shops[id] = { ...shops[id], ...plan };
        // The same person was made an owner who may only look, or no longer is one: signed out he must not have
        // the rights of the role before it (rules_global.view_only_owner point 2).
        if (role && role !== shops[id].role && [role, shops[id].role].includes("viewer")) shops[id] = { ...shops[id], role };
      }
    }
    await appDb.meta.put({ key: ACCOUNTS_KEY, shops });
    return shops;
  });
  const publish = () => setAccounts({ ...accounts, ...next });
  if (Dexie.currentTransaction) Dexie.currentTransaction.on("complete", publish);
  else publish();
}

// Tests only: as before the app started.
export function forgetShopAccounts() {
  setAccounts({});
}
