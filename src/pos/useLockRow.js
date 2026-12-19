import { useShopConnection } from "../sync/connection.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { isOwnerSession } from "../sync/role.js";

// The Lock row of the Menu (rules_global.owner_lock points 1 and 3), on the account sheet, the sidebar and the rail:
// "unlock" on a locked phone, whoever is signed in; "lock" for a signed-in owner whose shop is connected (they can
// sign in again after a forgotten PIN); null for everyone else: a salesperson, a shop never connected, signed out.
export function useLockRow() {
  const locked = useIsLocked();
  const { connected, auth } = useShopConnection();
  if (locked) return "unlock";
  return connected === true && isOwnerSession(auth) ? "lock" : null;
}

// What the row says, the same in both places.
export const LOCK_ROWS = Object.freeze({
  lock: Object.freeze({ label: "ownerLock.lock", detail: "ownerLock.lockHelp" }),
  unlock: Object.freeze({ label: "ownerLock.unlock" })
});
