// rules_global.combined_money part 6 (My money 33, All shops): a PULL-ONLY refresh of the owner's other
// shops on this phone, one at a time, when All shops is chosen. Each shop's database is opened for its
// pull alone (as joinShop does) and closed after; nothing is ever sent from those shops (no push: their
// held and actor rules stay with the engine, which runs for the open shop only). The open shop is never
// refreshed here. Offline or signed out: nothing is pulled and the lines show the last time.
// A failed pull (403, network) marks that shop only; its old figures stay in the total.
import Dexie from "dexie";
import { appDb, getDevice } from "../db/appDb.js";
import { createShopDatabase, shopDatabaseName } from "../db/db.js";
import { getAuthState, syncTransport } from "./auth.js";
import { pullOnce } from "./pull.js";

// Every refresh pull, whichever queue asks for it, runs after the one before has ended: never two at once.
let chain = Promise.resolve();
export function oneAtATime(run) {
  const next = chain.then(run);
  chain = next.catch(() => {});
  return next;
}

function browserOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function signedInFor(shopId) {
  const auth = getAuthState();
  return auth.state === "signedIn" && Boolean(auth.shopIds?.includes(shopId));
}

// The shop's own database, opened for its pull, or null when this phone has none (never made here).
async function openForPull(shopId) {
  if (!(await appDb.shops.get(shopId)) || !(await Dexie.exists(shopDatabaseName(shopId)))) return null;
  const device = await getDevice();
  const database = createShopDatabase(shopId);
  database.deviceId = device.deviceId;
  database.installId = device.installId;
  await database.open();
  return database;
}

/**
 * shopIds: the included shops (the open one is skipped). onShop(shopId, "updating" | "done" | "failed").
 * Returns { stop, done }: stop() ends the queue (leaving the screen, or another selection); the pull
 * already running finishes, and nothing is reported after stop.
 */
export function startCombinedRefresh(shopIds, {
  openId,
  onShop = () => {},
  fetchPage = syncTransport.fetchPage,
  isOnline = browserOnline,
  isSignedIn = signedInFor,
  open = openForPull,
  pull = pullOnce
} = {}) {
  let stopped = false;
  const queue = [...new Set(shopIds)].filter((id) => typeof id === "string" && id && id !== openId);
  const done = (async () => {
    for (const shopId of queue) {
      let outcome;
      try {
        outcome = await oneAtATime(async () => {
          if (stopped || !isOnline()) return "stop";
          if (!isSignedIn(shopId)) return "skip";
          onShop(shopId, "updating");
          const database = await open(shopId);
          if (!database) throw new Error("This shop is not on this phone.");
          try {
            const result = await pull(shopId, { fetchPage, database });
            if (result?.error) throw result.error;
          } finally {
            database.close();
          }
          return "done";
        });
      } catch (error) {
        console.warn(`Shop ${shopId} could not be updated.`, error?.status ?? error?.message ?? error);
        outcome = "failed";
      }
      if (outcome === "stop" || stopped) return;
      if (outcome !== "skip") onShop(shopId, outcome);
    }
  })();
  return { stop() { stopped = true; }, done };
}
