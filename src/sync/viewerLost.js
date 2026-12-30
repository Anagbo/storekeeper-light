// Wiring 92 for the owner who may only look (rules_global.view_only_owner): the owner removed him, or blocked this phone.
// Fetched only when he is refused (accessLost.js), or somebody at a sign-in (SignInScreens.jsx). The page (ViewerLost.jsx)
// says who did it and when, his sign-in here ends and the copies of all his shops leave this phone; one that holds
// something unsent from an earlier role stays, held as on 92.
import { accountsWithPhone } from "../db/shopAccounts.js";
import { currentShopCountry } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { accessLostReason, keepAccessLost, noteAccessLost } from "./accessLost.js";
import { endSession, getAuthState } from "./auth.js";
import { isViewerAccount, isViewerSession } from "./role.js";

const nameOf = ({ removedByName, byName }) => String(removedByName ?? byName ?? "").trim();

// Told at a sign-in, for the number typed. It is about him when the answer has a name (nobody else gets one) or this
// phone knows him by that number; else 92 is as it was.
export async function noteLostAtSignIn(error, phone) {
  const who = accountsWithPhone(toInternationalPhone(phone, currentShopCountry())).find(isViewerAccount);
  if (accessLostReason(error) === "moved_shop" || !(who || nameOf(error.body ?? {}))) {
    // Somebody else's number typed while he is signed in: the sign-in screen says it, his shops have no part in it.
    if (isViewerSession()) throw error;
    return noteAccessLost(error);
  }
  return keepAndFinish(error, who?.userId ?? null);
}

// Told while he is signed in. One shop closed for him while others stay goes by itself (viewerShops.js): null, no page.
export async function noteViewerLost(error, { shopId }) {
  const { userId, shopIds } = getAuthState();
  if (accessLostReason(error) === "removed_from_shop" && shopIds.length && !shopIds.includes(shopId)) return null;
  return keepAndFinish(error, userId);
}

// Kept first, so the page comes at once and a phone closed halfway goes on where it stopped. Without a name or a time from
// the server both stay out: the page then leaves the sentence out.
async function keepAndFinish(error, userId) {
  const body = error.body ?? {};
  const [name, time] = [nameOf(body), body.removedAt ?? body.at];
  const next = { reason: accessLostReason(error), viewer: true, userId, at: Date.now(), ...(name && Number.isFinite(time) && { byName: name, byAt: time }) };
  await keepAccessLost(next);
  await finishViewerLost(next);
  return next;
}

// Asked for by the page too, so that it also happens after a reload; at the same moment it is done once.
let finishing = null;
export function finishViewerLost({ reason, userId }) {
  finishing ??= (async () => {
    if (!userId) return; // A sign-in on a phone that has nothing of his.
    const auth = getAuthState();
    if (auth.state === "signedIn" && auth.userId === userId) await endSession();
    const { leaveAllShops } = await import("./viewerShops.js");
    await leaveAllShops(userId, reason);
  })().catch((error) => console.warn("His shops could not be taken off this phone.", error?.message ?? error)).finally(() => { finishing = null; });
  return finishing;
}
