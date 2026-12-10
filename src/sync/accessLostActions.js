// Wiring 92 (AccessLost): what Try again, Sign out and Continue in {shop} do. The state and the hold
// on the shop's unsent records are in src/sync/accessLost.js. Nothing here deletes a record.
import { appDb } from "../db/appDb.js";
import { getShopState } from "../db/shopState.js";
import { accessLostReason, clearAccessLost, getAccessLost, noteAccessLost } from "./accessLost.js";
import { ApiError, getAuthState, logout, refresh } from "./auth.js";
import { activeSyncEngine, startShopSync } from "./engine.js";
import { joinShop } from "./join.js";
import { switchShop } from "./shopSwitch.js";

const isSignOut = (error) => error?.status === 401 || error?.code === "signed_out";

// Try again: asks the server again. Answers
//   "back": access is back, the screen goes (the person is where they were);
//   "still": the server still refuses (the screen stays);
//   "signIn": this phone is not signed in, only a sign-in can ask again (no PIN is ever kept);
//   "noAnswer": no answer (offline or the server unreachable).
export async function tryAgainAccess({ refreshSession = refresh, sync = syncLostShop } = {}) {
  const lost = getAccessLost();
  if (!lost) return "back";
  if (getAuthState().state !== "signedIn") return "signIn";
  try {
    await refreshSession();
  } catch (error) {
    if (accessLostReason(error)) {
      await noteAccessLost(error, { shopId: lost.shopId });
      return "still";
    }
    if (isSignOut(error)) return "signIn";
    return error instanceof ApiError ? "still" : "noAnswer";
  }
  if (!getAuthState().shopIds?.includes(lost.shopId)) return "still";
  // The session lists the shop again: one sync (the hold ends for the same person, the outbox goes).
  const result = await sync(lost.shopId);
  if (result?.ok) {
    await clearAccessLost();
    return "back";
  }
  if (result?.skipped === "offline" || (result?.error && !(result.error instanceof ApiError))) return "noAnswer";
  return "still";
}

// The manual access check lifts the earlier refusal and checks the server even with an empty outbox.
function syncLostShop(shopId) {
  const engine = getShopState().shopId === shopId ? startShopSync(shopId) : activeSyncEngine();
  return engine ? engine.run("accessRetry") : Promise.resolve({ skipped: "noEngine" });
}

// Sign out: the server is told when it can be; the screen goes; the shop's records stay held.
export async function signOutAfterAccessLost({ signOut = logout } = {}) {
  try {
    await signOut();
  } catch {
    console.warn("The server could not be told about the sign-out; this phone is signed out.");
  }
  await clearAccessLost();
}

// Continue in {shop} (moved): the session is read again (it lists the new shop), the shop is joined
// when this phone does not have it yet, then it opens on Home. The old shop's records stay held.
export async function continueInNewShop({ refreshSession = refresh, join = joinShop, switchTo = switchShop } = {}) {
  const lost = getAccessLost();
  if (!lost?.toShopId) return false;
  await refreshSession();
  if (!getAuthState().shopIds?.includes(lost.toShopId)) throw new ApiError(403, "not_in_session");
  if (!(await appDb.shops.get(lost.toShopId))) await join(lost.toShopId, { open: false });
  await switchTo(lost.toShopId, { startRoute: { route: "Home", params: {} } });
  await clearAccessLost();
  return true;
}
