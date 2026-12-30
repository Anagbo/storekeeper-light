// One engine per open shop. Saves share the deadline of the oldest queued write.
// Runs are serialized, including triggers received while a request is in flight.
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
import { backoffDelayMs, pushOnce, readSyncState } from "./push.js";
import { roleInShop } from "./role.js";
import { onLocalSave } from "./saveSignal.js";
import { refreshSellerList, sellerListOf } from "./sellerList.js";
import { PULL_VISIBLE_INTERVAL_MS, PUSH_MAX_WAIT_MS, SHOP_SETTING_SEND_MS } from "./syncPolicy.js";

// Batches per run: 50 × 200 records is far more than a day of one shop.
const MAX_PUSH_BATCHES = 50;
const REFUSAL_WAVE = 20;
const RESEND_REFUSED = new Error("Some records could not be restored.");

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
  isVisible = () => true,
  intervalPullAllowed = isVisible,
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
  let pending = new Set();
  let refused = false;
  let saveTimer = null;
  let deadline = Infinity;
  let retryTimer = null;
  let retryReasons = new Set();
  let stopped = false;
  const listeners = new Set();

  const emit = (changes) => {
    status = { ...status, ...changes };
    for (const listener of listeners) listener(status);
  };

  function scheduleRetry(reasons) {
    timers.clearTimeout(retryTimer);
    if (stopped) return;
    for (const reason of reasons) retryReasons.add(reason);
    if (!isVisible()) return;
    retryTimer = unref(timers.setTimeout(() => {
      retryTimer = null;
      if (isVisible()) void request(retryReasons);
    }, backoffDelayMs(Math.max(1, status.failures), random())));
  }

  async function pushWaiting(reasons) {
    // The owner who may only look sends nothing (rules_global.view_only_owner point 2): only the pull runs. After a
    // 403 view_only the refresh brings his role, so the second try comes here and the refusal is not repeated.
    if (roleInShop(shopId) === "viewer") {
      clearWindow();
      return;
    }
    // Held records (wiring 92) stay in the outbox, untouched; only the pull is tried.
    const held = await isHeld(getAuthState());
    clearWindow();
    if (held) return;
    const oldest = await database.outbox.orderBy("createdAt").first();
    if (!oldest) return;
    const flush = ["manual", "retry", "online", "signIn", "accessRetry", "hidden", "ownerView", "resend", "shopSetting"].some((reason) => reasons.has(reason));
    const restoring = !flush && (reasons.has("start") || reasons.has("foreground")) &&
      await database.outbox.where("pushPriority").equals(1).first();
    if (!flush && !restoring && oldest.createdAt + PUSH_MAX_WAIT_MS > now()) {
      saved(oldest.createdAt);
      return;
    }
    let consecutiveRefusals = 0;
    for (let batch = 0; ; batch += 1) {
      const auth = getAuthState();
      if (batch && (stopped || !isOnline() || !isSignedIn() || await isHeld(auth))) return;
      const actorId = auth.state === "signedIn" ? auth.userId : null;
      const pushed = await pushOnce(shopId, { send: transport.send, actorId, database, now, isParked });
      if (pushed.error) throw pushed.error;
      if (pushed.restoreRefused) throw RESEND_REFUSED;
      if (pushed.sent) reasons.add("afterPush");
      if (!pushed.remaining || pushed.skipped) break;
      consecutiveRefusals = pushed.accepted ? 0 : consecutiveRefusals + pushed.rejected;
      if (consecutiveRefusals >= REFUSAL_WAVE && await database.outbox.where("pushPriority").equals(1).first()) {
        throw RESEND_REFUSED;
      }
      // A server that omits an acknowledgement must not cause a tight resend loop.
      if (pushed.accepted + pushed.rejected === 0) {
        if (await database.outbox.where("pushPriority").equals(1).first()) throw RESEND_REFUSED;
        scheduleRetry(["resend"]);
        break;
      }
      if (batch + 1 >= MAX_PUSH_BATCHES && !await database.outbox.where("pushPriority").equals(1).first()) {
        scheduleRetry(["resend"]);
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  async function syncOnce(reasons) {
    await pushWaiting(reasons);
    if (stopped || !isOnline() || !isSignedIn() || await isParked()) return false;
    const requestedPull = ["afterPush", "start", "foreground", "manual", "retry", "accessRetry", "resend", "pullRetry"].some((reason) => reasons.has(reason));
    const pull = requestedPull || (reasons.has("interval") && intervalPullAllowed()) ||
      (isVisible() && (await readSyncState(database)).pullPending === true);
    if (pull) {
      // If the pull fails, retry the pull. Sales queued after a successful flush get their own window.
      reasons.clear();
      reasons.add(requestedPull ? "pullRetry" : "interval");
      const pulled = await pullOnce(shopId, { fetchPage: transport.fetchPage, database, now });
      if (pulled.error) throw pulled.error;
    }
    const waitingPin = reasons.has("online") && Object.keys(sellerListOf(shopId).pending ?? {}).length > 0;
    if (pull || reasons.has("sellerPin") || reasons.has("signIn") || waitingPin) await readSellers();
    return pull;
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
  async function syncWithRefresh(reasons) {
    try {
      return await syncOnce(reasons);
    } catch (error) {
      if (error?.status !== 403) throw error;
      await refreshSession();
      if (!isSignedIn()) throw error;
      return syncOnce(reasons);
    }
  }

  async function runInner(reasons) {
    await prepare();
    if (stopped) return { skipped: "stopped" };
    if (reasons.has("signIn") || reasons.has("accessRetry")) refused = false;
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
      const synced = await syncWithRefresh(reasons);
      emit(synced
        ? { running: false, failures: 0, lastError: "", noAnswer: false, lastSyncedAt: now() }
        : { running: false });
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
      emit({ running: false, failures: status.failures + 1, lastError: String(error?.message ?? error), noAnswer: error !== RESEND_REFUSED && gotNoAnswer(error), waitingFor: signedOut ? "signIn" : "" });
      // A sleeping or unreachable server is retried with backoff; a sign-in ending waits for sign-in.
      if (!signedOut && !stopped) scheduleRetry(reasons);
      return { error };
    }
  }

  // Keep all requested work and let manual callers wait for their own flush.
  function request(reasons) {
    if (stopped) return Promise.resolve({ skipped: "stopped" });
    timers.clearTimeout(retryTimer);
    retryTimer = null;
    if (isVisible()) {
      for (const reason of retryReasons) pending.add(reason);
      retryReasons = new Set();
    }
    for (const reason of reasons) pending.add(reason);
    current ??= Promise.resolve().then(async () => {
      try {
        let result;
        do {
          const next = pending;
          pending = new Set();
          result = await runInner(next);
        } while (pending.size && !stopped);
        return result;
      } catch (error) {
        return { error };
      } finally {
        current = null;
      }
    });
    return current;
  }

  function run(reason = "manual") {
    return request([reason]);
  }

  function clearWindow() {
    timers.clearTimeout(saveTimer);
    saveTimer = null;
    deadline = Infinity;
  }

  function saved(createdAt = now()) {
    const due = createdAt + PUSH_MAX_WAIT_MS;
    if (stopped || refused || !isOnline() || !isVisible() || !isSignedIn() || due >= deadline) return;
    clearWindow();
    deadline = due;
    saveTimer = unref(timers.setTimeout(() => {
      clearWindow();
      if (isVisible()) void run("window");
    }, Math.max(0, due - now())));
  }

  function suspendTimers() {
    clearWindow();
    timers.clearTimeout(retryTimer);
    retryTimer = null;
  }

  return {
    run,
    saved,
    suspendTimers,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      suspendTimers();
      listeners.clear();
    },
    // In flight now.
    idle: () => current ?? Promise.resolve(),
    // Runs a task while no sync of this shop runs; a sync asked for meanwhile comes after it.
    async alone(task) {
      while (current) await current;
      const done = Promise.resolve().then(task);
      const over = () => {
        current = null;
        if (pending.size) void request([]);
      };
      current = done.then(over, over);
      return done;
    }
  };
}

// --- The engine of the open shop, with its triggers ---

let active = null;

// Starts the engine of `shopId` (the open shop) with every trigger, and stops the one before.
// Returns the engine. `target` is the window (online event); `timers` holds setInterval.
export function startShopSync(shopId, { target = globalThis, page = target.document, timers = globalThis, ...options } = {}) {
  if (active?.shopId === shopId) return active.engine;
  stopShopSync();
  let visible = page?.visibilityState !== "hidden";
  let deviceCount = null;
  let interval = null;
  const intervalPullAllowed = () => visible && (deviceCount === null || deviceCount >= 2);
  const engine = createSyncEngine({ shopId, timers, isVisible: () => visible, intervalPullAllowed, ...options });
  function updateInterval() {
    if (!intervalPullAllowed()) {
      timers.clearInterval(interval);
      interval = null;
    } else if (interval === null) {
      interval = unref(timers.setInterval(() => {
        if (intervalPullAllowed()) void engine.run("interval");
      }, PULL_VISIBLE_INTERVAL_MS));
    }
  }
  const visibility = (next) => {
    if (next === visible) return;
    visible = next;
    updateInterval();
    if (!visible) engine.suspendTimers();
    void engine.run(visible ? "foreground" : "hidden");
  };
  const onVisibility = () => visibility(page.visibilityState !== "hidden");
  const onPageHide = () => visibility(false);
  const onPageShow = () => visibility(page?.visibilityState !== "hidden");
  page?.addEventListener?.("visibilitychange", onVisibility);
  target.addEventListener?.("pagehide", onPageHide);
  target.addEventListener?.("pageshow", onPageShow);
  const online = () => void engine.run("online");
  target.addEventListener?.("online", online);
  updateInterval();
  // rules_global.sync_status (12 Dec 2026): a change to the SHOP record (a shop setting other phones
  // read, such as Salespersons must add items; only the owner can write it) is sent at once, like the
  // owner opening Staff and devices, after a one-second pause that each further change restarts, so
  // quick changes go in one push. Held, paused or offline it waits as any record does.
  let shopSend = null;
  const stopSave = onLocalSave((change) => {
    if (change?.shopId && change.shopId !== shopId) return;
    engine.saved(change?.createdAt);
    if (change?.table !== "shop") return;
    timers.clearTimeout(shopSend);
    shopSend = unref(timers.setTimeout(() => {
      shopSend = null;
      void engine.run("shopSetting");
    }, SHOP_SETTING_SEND_MS));
  });
  let wasSignedIn = getAuthState().state === "signedIn";
  const stopAuth = subscribeAuth((auth, source) => {
    const signedIn = auth.state === "signedIn";
    if (signedIn && !wasSignedIn && source !== "storage") void engine.run("signIn");
    wasSignedIn = signedIn;
  });
  active = {
    shopId,
    engine,
    setDeviceCount(count) {
      deviceCount = count;
      updateInterval();
    },
    stop() {
      page?.removeEventListener?.("visibilitychange", onVisibility);
      target.removeEventListener?.("pagehide", onPageHide);
      target.removeEventListener?.("pageshow", onPageShow);
      target.removeEventListener?.("online", online);
      timers.clearInterval(interval);
      timers.clearTimeout(shopSend);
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

// A successful Staff and devices read supplies the open shop's count for this session.
export function noteShopDeviceCount(shopId, count) {
  if (active?.shopId === shopId) active.setDeviceCount(count);
}

export function activeSyncEngine(shopId) {
  if (shopId !== undefined && active?.shopId !== shopId) return null;
  return active?.engine ?? null;
}
