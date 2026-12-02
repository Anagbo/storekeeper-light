// Client sync 2, step 3: one sync engine per open shop (backend-and-sync-design.md sections 3.5 and
// 13). A run pushes the outbox (batch after batch) and then pulls. Triggers: app start, 5 to 10
// seconds after a save (debounced), the browser coming online, every 5 minutes while the app is open,
// and a sign-in. One run at a time per shop (a trigger during a run asks for one more run after it).
// Never blocks the UI: runs are background promises and every failure is caught. Offline or signed
// out, it waits quietly; after a failure it tries again with backoff (5 s doubling to 15 minutes).
import { currentShopDatabase } from "../db/db.js";
import { getAuthState, loadAuth, subscribeAuth, syncTransport } from "./auth.js";
import { pullOnce } from "./pull.js";
import { backoffDelayMs, pushOnce } from "./push.js";
import { onLocalSave } from "./saveSignal.js";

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
  return auth.state === "signedIn" && (!auth.shopIds?.length || auth.shopIds.includes(shopId));
}

export function createSyncEngine({
  shopId,
  database = currentShopDatabase(),
  transport = syncTransport,
  isSignedIn = () => signedInFor(shopId),
  isOnline = browserOnline,
  prepare = loadAuth,
  now = () => Date.now(),
  random = Math.random,
  timers = globalThis
} = {}) {
  let status = { running: false, failures: 0, lastError: "", lastSyncedAt: null, waitingFor: "" };
  let current = null;
  let again = false;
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
    for (let batch = 0; batch < MAX_PUSH_BATCHES; batch += 1) {
      const auth = getAuthState();
      const actorId = auth.state === "signedIn" ? auth.userId : null;
      const pushed = await pushOnce(shopId, { send: transport.send, actorId, database, now });
      if (pushed.error) throw pushed.error;
      if (!pushed.remaining || pushed.sent === 0) break;
    }
    const pulled = await pullOnce(shopId, { fetchPage: transport.fetchPage, database, now });
    if (pulled.error) throw pulled.error;
  }

  async function runInner() {
    await prepare();
    if (stopped) return { skipped: "stopped" };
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
      await syncOnce();
      emit({ running: false, failures: 0, lastError: "", lastSyncedAt: now() });
      return { ok: true };
    } catch (error) {
      const signedOut = error?.status === 401 || error?.code === "signed_out";
      emit({ running: false, failures: status.failures + 1, lastError: String(error?.message ?? error), waitingFor: signedOut ? "signIn" : "" });
      // A sleeping or unreachable server is retried with backoff; a sign-in ending waits for sign-in.
      if (!signedOut && !stopped) scheduleRetry();
      return { error };
    }
  }

  // One run (or the one already running, with one more after it). Never rejects.
  function run(reason = "manual") {
    if (stopped) return Promise.resolve({ skipped: "stopped" });
    if (current) {
      again = true;
      return current;
    }
    current = runInner()
      .catch((error) => ({ error }))
      .finally(() => {
        current = null;
        if (again && !stopped) {
          again = false;
          void run(`${reason}+again`);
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
