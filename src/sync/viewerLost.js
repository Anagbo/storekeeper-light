// Wiring 92 for the owner who may only look (rules_global.view_only_owner): the owner removed him, or blocked this phone.
// Fetched only then (accessLost.js). The page says who did it and when, his sign-in here ends and the copies of all his
// shops leave this phone; one that holds something unsent from an earlier role stays, held as on 92.
import { keepAccessLost } from "./accessLost.js";
import { endSession, getAuthState } from "./auth.js";
import { leaveAllShops } from "./viewerShops.js";

// Kept first, so the page comes at once and a phone closed halfway goes on where it stopped (finishViewerLost). Without
// a name or a time from the server both stay out: the page then leaves the sentence out.
export async function noteViewerLost(error, { reason, userId, now }) {
  const { removedByName, removedAt, byName, at } = error.body ?? {};
  const name = String(removedByName ?? byName ?? "").trim();
  const time = removedAt ?? at;
  const next = { reason, viewer: true, userId, at: now, ...(name && Number.isFinite(time) && { byName: name, byAt: time }) };
  await keepAccessLost(next);
  await finishViewerLost(next);
  return next;
}

// Also after a reload while the page is up. Done twice it changes nothing.
export async function finishViewerLost({ reason, userId }) {
  if (!userId) return; // A sign-in on a phone that has nothing of his.
  try {
    const auth = getAuthState();
    if (auth.state === "signedIn" && auth.userId === userId) await endSession();
    await leaveAllShops(userId, reason);
  } catch (error) {
    console.warn("His shops could not be taken off this phone.", error?.message ?? error);
  }
}
