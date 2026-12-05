// The one role check (owner decision, 2 Dec 2026): an account is an owner or a salesperson, never both.
// Every screen asks useIsOwner(), other code isOwner(); nothing else reads a role.
// - The shop was never signed in to (local only, not parked): owner.
// - Signed in: the session's role; an unknown role counts as salesperson.
// - Signed out: the role of the last sign-in to the shop (src/db/shopAccounts.js), also after a restart;
//   an unknown role counts as salesperson.
import { useSyncExternalStore } from "react";
import { shopAccount, subscribeShopAccounts } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { getAuthState, subscribeAuth } from "./auth.js";

const known = (role) => (role === "owner" ? "owner" : "salesperson");

// A person in a shop's staff list from the server, not the signed-in user.
export function isListedOwner(member) {
  return member?.role === "owner";
}

// A shop's kept account (src/db/shopAccounts.js) is an owner's: whose shops Your shops (85) lists.
export function isOwnerAccount(account) {
  return account?.role === "owner";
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

export function currentRole() {
  const { shopId, parked } = getShopState();
  return roleFor({ auth: getAuthState(), shopId, account: shopAccount(shopId), parked });
}

export function isOwner() {
  return currentRole() === "owner";
}

function subscribe(listener) {
  const stops = [subscribeAuth(listener), subscribeShop(listener), subscribeShopAccounts(listener)];
  return () => stops.forEach((stop) => stop());
}

export function useIsOwner() {
  return useSyncExternalStore(subscribe, isOwner);
}
