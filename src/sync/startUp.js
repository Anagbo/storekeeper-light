// The app's first step (App.jsx). Wiring 90 reload rule (5 Dec 2026): a local shop whose records
// question was never answered (`pendingChoice`, src/db/shops.js) is asked about again before any shop
// opens, in a signed-in owner session; the server shop opens after the answer. A salesperson session
// never sees it: the shop is parked, the flag stays for the owner. Signed out, the app starts as usual
// (the next owner sign-in asks again).
import { countLocalRecords } from "../db/localRecords.js";
import { isPendingChoice, lastUsedShop, listShops, parkShop, startShops } from "../db/shops.js";
import { getAuthState, loadAuth } from "./auth.js";
import { askLocalRecordsQuestion, planShopLimit } from "./localRecordsQuestion.js";
import { loadOwnerLock } from "./ownerLock.js";
import { isOwnerSession, isViewerSession } from "./role.js";

async function resumeQuestion() {
  const rows = await listShops();
  const local = rows.find(isPendingChoice);
  if (!local) return false;
  await loadAuth();
  const auth = getAuthState();
  if (auth.state !== "signedIn") return false;
  if (!isOwnerSession(auth)) {
    await parkShop(local.id, await countLocalRecords(local.id));
    return false;
  }
  const serverIds = (auth.shopIds ?? []).filter((id) => id !== local.id);
  const target = await lastUsedShop(serverIds.filter((id) => rows.some((row) => row.id === id)));
  if (!target) return false;
  // The plan's shop limit is the one the phone keeps (limit("max_shops")); none known: a full plan is the
  // server's refusal.
  askLocalRecordsQuestion({ localId: local.id, target, counts: await countLocalRecords(local.id), next: null, maxShops: planShopLimit(null, target), shopCount: serverIds.length });
  return true;
}

// Returns { question: true } when the question is asked and no shop is open yet, else opens the start
// shop (src/db/shops.js startShops).
export async function startUp() {
  // The question below is drawn before any shop is open (openShop reads the lock for every other start).
  await loadOwnerLock();
  if (await resumeQuestion()) return { question: true };
  await startShops();
  void resumeViewer().catch(() => {});
  return { question: false };
}

// The owner who may only look closed the app while his first shop was loading: it goes on (src/sync/viewerShops.js).
async function resumeViewer() {
  if (isViewerSession(await loadAuth())) await (await import("./viewerShops.js")).resumeFirstShop();
}
