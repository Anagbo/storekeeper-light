// The one role check (owner decision, 2 Dec 2026): an account is an owner, a salesperson or an owner who may only
// look (viewer, rules_global.view_only_owner), one of them, never two.
// What a person may do is asked with can(name) / useCan(name) and limit(name) (below). isOwner(),
// useIsOwner(), isViewer(), isListedOwner() and isListedViewer() stay for who the person is (not what they may
// do); nothing else reads a role. "Not the owner" does not mean a salesperson.
// - The shop was never signed in to (local only, not parked): owner.
// - Signed in: the session's role (a reply with any other role is refused, auth.js isSession).
// - Signed out: the role of the last sign-in to the shop (src/db/shopAccounts.js), also after a restart.
// - A role this phone never learned (null, an account from before roles were kept) counts as salesperson.
import { useSyncExternalStore } from "react";
import { accountsWithPhone, shopAccount, subscribeShopAccounts } from "../db/shopAccounts.js";
import { currentShopCountry, getShopState, subscribeShop } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { getAuthState, subscribeAuth } from "./auth.js";
import { CAPABILITIES, capabilitiesForRole, capabilitiesHeld, isCapability, SALESPERSON_CAPABILITIES } from "./capabilities.js";
import { isLocked, subscribeOwnerLock } from "./ownerLock.js";

const known = (role) => (role === "owner" || role === "viewer" ? role : "salesperson");

// A person in a shop's staff list from the server, not the signed-in user.
export function isListedOwner(member) {
  return member?.role === "owner";
}

// The same list: the owner who may only look. Never counted or listed as a salesperson.
export function isListedViewer(member) {
  return member?.role === "viewer";
}

export function isViewerAccount(account) {
  return account?.role === "viewer";
}

// A shop's kept account (src/db/shopAccounts.js) is an owner's: whose shops Your shops (85) lists.
export function isOwnerAccount(account) {
  return account?.role === "owner";
}

// A kept account or a session reply that says salesperson (not an unknown role).
export function isSalespersonAccount(account) {
  return account?.role === "salesperson";
}

// 78, before the PIN is saved: is this number known on this phone as an owner's? The server's "PIN change
// required" does not say who the person is, so only what an earlier sign-in kept can tell. A number that was
// never signed in here, or that was also a salesperson's, is a no.
export function isKnownOwnerPhone(phone) {
  const number = toInternationalPhone(phone, currentShopCountry());
  if (!number) return false;
  const auth = getAuthState();
  const kept = [...accountsWithPhone(number), ...(auth.phone === number ? [auth] : [])].filter(({ role }) => role);
  return kept.length > 0 && kept.every(isOwnerAccount);
}

// Contract 78, ROLE IN THE SERVER REPLY: the account's role in a 403 pin_change_required, as the route params
// of 78: { role }, or {} when the reply has none (an older server) or one this app does not know.
export function pinChangeRoleParams(error) {
  const role = error?.body?.role;
  return role === "owner" || role === "salesperson" || role === "viewer" ? { role } : {};
}

// 78: whether an owner chooses the PIN. The reply's role first, then what this phone kept of the number.
export function ownerChoosesPin({ role } = {}, phone) {
  return role ? role === "owner" : isKnownOwnerPhone(phone);
}

// Pure. `account` is the shop's kept account, or null when nobody ever signed in to it.
// A parked shop (wiring 74, src/db/shops.js) is never "local only": signed in, the session's role (a
// salesperson session is never owner there); signed out, the kept account's role, else salesperson.
export function roleFor({ auth, shopId, account, parked = false }) {
  const signedIn = auth?.state === "signedIn";
  if (parked) return known(signedIn ? auth.role : account?.role);
  if (!account && !(signedIn && auth.shopIds?.includes(shopId))) return "owner";
  return known(signedIn ? auth.role : account.role);
}

// A signed-in owner session (any shop): the only session that may open a parked shop (src/db/shops.js).
export function isOwnerSession(auth = getAuthState()) {
  return auth?.state === "signedIn" && known(auth.role) === "owner";
}

// A signed-in session of the owner who may only look (any shop).
export function isViewerSession(auth = getAuthState()) {
  return auth?.state === "signedIn" && isViewerAccount(auth);
}

// The owner who may only look, for the app itself. "waiting": he is signed in and none of his shops is open yet (his first
// one is loading, viewerShops.js); "here": the open shop is one of his, signed in or not; null: somebody else.
const viewerStage = () => {
  const { shopIds } = getAuthState();
  if (isViewerSession() && shopIds.length && !shopIds.includes(getShopState().shopId)) return "waiting";
  return isViewer() ? "here" : null;
};
export const useViewerStage = () => useSyncExternalStore(subscribe, viewerStage);

// The role in one shop on this phone, open or not (a shop being opened is written to before it is the open one).
export function roleInShop(shopId) {
  const open = getShopState();
  return roleFor({ auth: getAuthState(), shopId, account: shopAccount(shopId), parked: open.shopId === shopId && open.parked });
}

export function currentRole() {
  return roleInShop(getShopState().shopId);
}

export function isOwner() {
  return currentRole() === "owner";
}

export function isViewer() {
  return currentRole() === "viewer";
}

function subscribe(listener) {
  const stops = [subscribeAuth(listener), subscribeShop(listener), subscribeShopAccounts(listener), subscribeOwnerLock(listener)];
  return () => stops.forEach((stop) => stop());
}

export function useIsOwner() {
  return useSyncExternalStore(subscribe, isOwner);
}

export function useIsViewer() {
  return useSyncExternalStore(subscribe, isViewer);
}

// --- Capabilities (docs/handoff/contract/capabilities.json): the server decides, the app asks. ---
// Whose kept values count is decided exactly like the role above: never signed in (local only, not
// parked) = every capability and no limits; signed in = the session's; signed out = the kept account's.
// A session or account without a list (an older reply) has its role's capabilities.
const LOCAL_ONLY = Object.freeze({ capabilities: CAPABILITIES, limits: Object.freeze({}) });

// planCapabilities: the shop's plan before the role (planAllows below), null when it was never sent.
function holderPlan(holder) {
  const planCapabilities = Array.isArray(holder?.planCapabilities) ? holder.planCapabilities : null;
  if (Array.isArray(holder?.capabilities)) return { capabilities: capabilitiesHeld(holder.role, holder.capabilities), limits: holder.limits ?? {}, planCapabilities };
  return { capabilities: capabilitiesForRole(known(holder?.role)), limits: {}, planCapabilities };
}

// Pure, the same arguments as roleFor.
export function planFor({ auth, shopId, account, parked = false }) {
  const signedIn = auth?.state === "signedIn";
  if (parked) return holderPlan(signedIn ? auth : account);
  if (!account && !(signedIn && auth.shopIds?.includes(shopId))) return LOCAL_ONLY;
  return holderPlan(signedIn ? auth : account);
}

// The account's own plan, also while the phone is locked.
function accountPlan() {
  const { shopId, parked } = getShopState();
  return planFor({ auth: getAuthState(), shopId, account: shopAccount(shopId), parked });
}

// rules_global.owner_lock point 1: while the owner lock is on, only what a salesperson may do AND the plan
// has. The list is made once per plan list: useCanCheck needs the same array on every call.
let lockedFrom = null;
let lockedCapabilities = null;
function salespersonPartOf(capabilities) {
  if (lockedFrom !== capabilities) {
    lockedCapabilities = Object.freeze(capabilities.filter((name) => SALESPERSON_CAPABILITIES.includes(name)));
    lockedFrom = capabilities;
  }
  return lockedCapabilities;
}

function currentPlan() {
  const plan = accountPlan();
  return isLocked() ? { ...plan, capabilities: salespersonPartOf(plan.capabilities) } : plan;
}

// What the signed-in account itself may do, locked or not (rules_global.owner_lock point 8). Only for a value
// that is saved and never shown; a screen, a route or a refusal asks can().
export function accountCan(name) {
  return isCapability(name) && accountPlan().capabilities.includes(name);
}

// May the person do this now? A name that is not one of the capabilities is a no.
export function can(name) {
  return isCapability(name) && currentPlan().capabilities.includes(name);
}

export function useCan(name) {
  return useSyncExternalStore(subscribe, () => can(name));
}

// For a list of rows or routes that each need a different capability (src/pos/ownerRoutes.js): a can()
// that redraws the screen when the capabilities change.
export function useCanCheck() {
  const capabilities = useSyncExternalStore(subscribe, () => currentPlan().capabilities);
  return (name) => isCapability(name) && capabilities.includes(name);
}

// rules_global.looks_setting: does the shop's PLAN allow it, for everyone who sees the shop? The same answer
// for the owner, a salesperson and a locked phone. Not what the person may do: that is can(). Only the list
// the server sent says yes: a shop never connected, or a session kept from before the list, is a no until
// the next sign-in or refresh. Never works from the plan's id or price.
export function planAllows(name) {
  return isCapability(name) && accountPlan().planCapabilities?.includes(name) === true;
}

export function usePlanAllows(name) {
  return useSyncExternalStore(subscribe, () => planAllows(name));
}

// Has the server ever said what the shop's plan allows? While it has not, a no of planAllows is not the plan's own
// answer, so a screen does not say "Your plan does not include this."
export function planAnswered() {
  return Array.isArray(accountPlan().planCapabilities);
}

export function usePlanAnswered() {
  return useSyncExternalStore(subscribe, planAnswered);
}

// A plan limit (max_salespersons, max_shops, ...): a whole number, or null when there is none. For the
// open shop, or for `shopId` (a server shop while a local-only one is still open, wiring 90).
export function limit(name, { shopId } = {}) {
  const plan = shopId === undefined
    ? currentPlan()
    : planFor({ auth: getAuthState(), shopId, account: shopAccount(shopId) });
  const value = plan.limits?.[name];
  return Number.isSafeInteger(value) ? value : null;
}
