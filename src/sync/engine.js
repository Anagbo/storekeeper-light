// Client sync 2, step 3: one sync engine per open shop (backend-and-sync-design.md sections 3.5 and
// 13). A run pushes the outbox (batch after batch) and then pulls. Triggers: app start, 5 to 10
// seconds after a save (debounced), the browser coming online, every 5 minutes while the app is open,
// and a sign-in. One run at a time per shop (a trigger during a run asks for one more run after it).
// Never blocks the UI: runs are background promises and every failure is caught. Offline or signed
// out, it waits quietly; after a failure it tries again with backoff (5 s doubling to 15 minutes).
// A 403 (a removed or moved salesperson, a blocked device): one refresh, which reads the shops list
// again; when the shop is gone from it or the answer is still 403, this shop stops syncing and shows
// Sign in to sync until a sign-in or a restart. Nothing on the phone is deleted.
// Wiring 92: when that 403 names a reason (removed_from_shop, moved_shop, device_revoked) the
// access-lost screen comes up and the shop's unsent records are held (src/sync/accessLost.js): a held
// shop never pushes, whoever is signed in, until the person the records belong to is signed in to it
// again. Its pull runs only when the server allows it (a removed person gets 403 there too: no sync).
import { currentShopDatabase } from "../db/db.js";
import { isParkedShop } from "../db/shops.js";
import { accessLostReason, noteAccessLost, outboxHeld } from "./accessLost.js";
import { getAuthState, loadAuth, refresh, subscribeAuth, syncTransport } from "./auth.js";
import { gotNoAnswer } from "../pos/serverReach.js";
import { pullOnce } from "./pull.js";
import { backoffDelayMs, pushOnce } from "./push.js";
import { onLocalSave } from "./saveSignal.js";
import { refreshSellerList } from "./sellerList.js";

export const SAVE_DEBOUNCE_MS = 7_000;
export const PERIODIC_SYNC_MS = 5 * 60_000;
// Batches per run: 50 × 200 records is far more than a day of one shop.
const MAX_PUSH_BATCHES = 50;

// A sync timer never keeps a process alive (Node tests that render the app); no effect in a browser.
function unref(handle) {
  handle?.unref?.();
  return handle;
}

function browserOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function signedInFor(shopId) {
  const auth = getAuthState();
  return auth.state === "signedIn" && Boolean(auth.shopIds?.includes(shopId));
}

export function createSyncEngine({
  shopId,
  database = currentShopDatabase(),
  transport = syncTransport,
  isSignedIn = () => signedInFor(shopId),
  isParked = () => isParkedShop(shopId),
  isOnline = browserOnline,
  prepare = loadAuth,
  refreshSession = refresh,
  isHeld = (auth) => outboxHeld(shopId, auth),
  onAccessLost = (error) => noteAccessLost(error, { shopId }),
  now = () => Date.now(),
  random = Math.random,
  timers = globalThis
} = {}) {
  let status = { running: false, failures: 0, lastError: "", noAnswer: false, lastSyncedAt: null, waitingFor: "" };
  let current = null;
  let again = "";
  let refused = false;
  let saveTimer = null;
  let retryTimer = null;
  let stopped = false;
  const listeners = new Set();

  const emit = (changes) => {
    status = { ...status, ...changes };
    for (const listener of listeners) listener(status);
  };

  function scheduleRetry() {
    timers.clearTimeout(retryTimer);
    retryTimer = unref(timers.setTimeout(() => {
      retryTimer = null;
      void run("retry");
    }, backoffDelayMs(status.failures, random())));
  }

  async function syncOnce() {
    // Held records (wiring 92) stay in the outbox, untouched; only the pull is tried.
    const held = await isHeld(getAuthState());
    for (let batch = 0; !held && batch < MAX_PUSH_BATCHES; batch += 1) {
      const auth = getAuthState();
      const actorId = auth.state === "signedIn" ? auth.userId : null;
      const pushed = await pushOnce(shopId, { send: transport.send, actorId, database, now });
      if (pushed.error) throw pushed.error;
      if (!pushed.remaining || pushed.sent === 0) break;
    }
    const pulled = await pullOnce(shopId, { fetchPage: transport.fetchPage, database, now });
    if (pulled.error) throw pulled.error;
    await readSellers();
  }

  // Shared phone: the seller list is read at every sync (a sign-in starts one). It never fails the
  // sync: offline or refused, the phone keeps what it has.
  async function readSellers() {
    if (typeof transport.fetchSellers !== "function") return;
    try {
      await refreshSellerList(shopId, { fetchSellers: transport.fetchSellers, sendSellerPin: transport.sendSellerPin, database });
    } catch {
      // Kept as it was; the next sync reads it again.
    }
  }

  // One sync; on a 403 the session is refreshed once and the sync tried again if the shop is still ours.
  async function syncWithRefresh() {
    try {
      await syncOnce();
    } catch (error) {
      if (error?.status !== 403) throw error;
      await refreshSession();
      if (!isSignedIn()) throw error;
      await syncOnce();
    }
  }

  async function runInner() {
    await prepare();
    if (stopped) return { skipped: "stopped" };
    if (refused) return { skipped: "refused" };
    // Wiring 74: a parked shop never syncs, even when a session lists it.
    if (await isParked()) return { skipped: "parked" };
    if (!isSignedIn()) {
      emit({ waitingFor: "signIn" });
      return { skipped: "signedOut" };
    }
    if (!isOnline()) {
      emit({ waitingFor: "online" });
      return { skipped: "offline" };
    }
    emit({ running: true, waitingFor: "" });
    try {
      await syncWithRefresh();
      emit({ running: false, failures: 0, lastError: "", noAnswer: false, lastSyncedAt: now() });
      return { ok: true };
    } catch (error) {
      refused = error?.status === 403;
      if (accessLostReason(error)) {
        try {
          await onAccessLost(error);
        } catch (noteError) {
          console.warn("The access-lost state could not be kept.", noteError?.message);
        }
      }
      const signedOut = refused || error?.status === 401 || error?.code === "signed_out";
      emit({ running: false, failures: status.failures + 1, lastError: String(error?.message ?? error), noAnswer: gotNoAnswer(error), waitingFor: signedOut ? "signIn" : "" });
      // A sleeping or unreachable server is retried with backoff; a sign-in ending waits for sign-in.
      if (!signedOut && !stopped) scheduleRetry();
      return { error };
    }
  }

  // One run (or the one already running, with one more after it). Never rejects.
  function run(reason = "manual") {
    if (stopped) return Promise.resolve({ skipped: "stopped" });
    if (current) {
      // A sign-in asked for during a run is kept as one: it lifts a refusal.
      if (again !== "signIn") again = reason;
      return current;
    }
    if (reason === "signIn") refused = false;
    current = runInner()
      .catch((error) => ({ error }))
      .finally(() => {
        current = null;
        if (again && !stopped) {
          const next = again;
          again = "";
          void run(next);
        }
      });
    return current;
  }

  // A save: one run a few seconds after the last save of a burst.
  function saved() {
    if (stopped) return;
    timers.clearTimeout(saveTimer);
    saveTimer = unref(timers.setTimeout(() => {
      saveTimer = null;
      void run("save");
    }, SAVE_DEBOUNCE_MS));
  }

  return {
    run,
    saved,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      timers.clearTimeout(saveTimer);
      timers.clearTimeout(retryTimer);
      listeners.clear();
    },
    // In flight now (tests).
    idle: () => current ?? Promise.resolve()
  };
}

// --- The engine of the open shop, with its triggers ---

let active = null;

// Starts the engine of `shopId` (the open shop) with every trigger, and stops the one before.
// Returns the engine. `target` is the window (online event); `timers` holds setInterval.
export function startShopSync(shopId, { target = globalThis, timers = globalThis, ...options } = {}) {
  if (active?.shopId === shopId) return active.engine;
  stopShopSync();
  const engine = createSyncEngine({ shopId, timers, ...options });
  const online = () => void engine.run("online");
  target.addEventListener?.("online", online);
  const interval = unref(timers.setInterval(() => void engine.run("periodic"), PERIODIC_SYNC_MS));
  const stopSave = onLocalSave(() => engine.saved());
  let wasSignedIn = getAuthState().state === "signedIn";
  const stopAuth = subscribeAuth((auth) => {
    const signedIn = auth.state === "signedIn";
    if (signedIn && !wasSignedIn) void engine.run("signIn");
    wasSignedIn = signedIn;
  });
  active = {
    shopId,
    engine,
    stop() {
      target.removeEventListener?.("online", online);
      timers.clearInterval(interval);
      stopSave();
      stopAuth();
      engine.stop();
    }
  };
  void engine.run("start");
  return engine;
}

export function stopShopSync() {
  active?.stop();
  active = null;
}

export function activeSyncEngine() {
  return active?.engine ?? null;
}
