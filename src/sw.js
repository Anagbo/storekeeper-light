import { NavigationRoute, registerRoute } from "workbox-routing";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { StaleWhileRevalidate } from "workbox-strategies";
import { createIdempotencyKey, createSyncPayload, postSyncBatch, TABLES } from "./lib/syncPayload.js";

// 1G-1: one database per shop; the app database lists them (src/db/appDb.js, src/db/db.js).
const APP_DATABASE_NAME = "storekeeper-app";
const SHOP_DATABASE_PREFIX = "storekeeper-shop-";
const SYNC_ENDPOINT = import.meta.env.VITE_SYNC_ENDPOINT?.trim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// D10: a navigation to /api must reach the server, not be answered with the app shell.
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//] }));
registerRoute(
  ({ request, url }) =>
    ["script", "style", "font"].includes(request.destination) &&
    !url.pathname.startsWith("/_vercel/"),
  new StaleWhileRevalidate({
    cacheName: "storekeeper-runtime-assets",
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 })
    ]
  })
);

// D9: a new service worker waits for the app to be closed. It used to skip waiting on install,
// which reloaded the page in the middle of a sale and lost the draft. SKIP_WAITING below is
// kept for a future "Update ready" prompt.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
});

// Opens a database the app made, or resolves null when there is none: the worker never creates
// one (the app owns every schema).
function openExistingDatabase(name) {
  return new Promise((resolve, reject) => {
    let created = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        created = true;
        request.transaction.abort();
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => (created ? resolve(null) : reject(request.error));
  });
}

function readShopIds(appDatabase) {
  return new Promise((resolve, reject) => {
    if (!appDatabase.objectStoreNames.contains("shops")) {
      resolve([]);
      return;
    }
    const request = appDatabase.transaction("shops", "readonly").objectStore("shops").getAllKeys();
    request.onsuccess = () => resolve(request.result.filter((id) => typeof id === "string"));
    request.onerror = () => reject(request.error);
  });
}

function readPending(db) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(TABLES, "readonly");
    const records = {};
    let remaining = TABLES.length;

    for (const tableName of TABLES) {
      const request = transaction.objectStore(tableName).index("syncStatus").getAll("pending");
      request.onsuccess = () => {
        records[tableName] = request.result;
        remaining -= 1;
        if (remaining === 0) resolve(records);
      };
      request.onerror = () => reject(request.error);
    }
    transaction.onerror = () => reject(transaction.error);
  });
}

function getAcknowledgedIds(body) {
  const acknowledged = body?.acknowledged;
  if (!acknowledged || typeof acknowledged !== "object") {
    throw new Error("The sync server response is missing acknowledged record IDs.");
  }

  return Object.fromEntries(TABLES.map((tableName) => {
    const ids = acknowledged[tableName];
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" && typeof id !== "number")) {
      throw new Error(`The sync server response has an invalid ${tableName} acknowledgment list.`);
    }
    return [tableName, new Set(ids)];
  }));
}

function markAcknowledged(db, records, acknowledged) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(TABLES, "readwrite");

    for (const tableName of TABLES) {
      const store = transaction.objectStore(tableName);
      for (const record of records[tableName]) {
        if (!acknowledged[tableName].has(record.id)) continue;
        const request = store.get(record.id);
        request.onsuccess = () => {
          const current = request.result;
          if (current?.syncStatus === "pending" && current.updatedAt === record.updatedAt) {
            store.put({ ...current, syncStatus: "synced", synced: true });
          }
        };
      }
    }

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function syncPendingRecords() {
  if (!SYNC_ENDPOINT) return;

  const appDatabase = await openExistingDatabase(APP_DATABASE_NAME);
  if (!appDatabase) return;
  let shopIds;
  try {
    shopIds = await readShopIds(appDatabase);
  } finally {
    appDatabase.close();
  }
  for (const shopId of shopIds) await syncShop(SHOP_DATABASE_PREFIX + shopId);
}

async function syncShop(name) {
  const db = await openExistingDatabase(name);
  if (!db) return;
  try {
    const records = await readPending(db);
    if (!TABLES.some((tableName) => records[tableName].length > 0)) return;

    const { body, serializedBody } = createSyncPayload(records);
    const response = await postSyncBatch(
      SYNC_ENDPOINT,
      body,
      await createIdempotencyKey(serializedBody)
    );

    const acknowledged = getAcknowledgedIds(await response.json());
    await markAcknowledged(db, records, acknowledged);
  } finally {
    db.close();
  }
}

self.addEventListener("sync", (event) => {
  if (event.tag === "storekeeper-sync") event.waitUntil(syncPendingRecords());
});
