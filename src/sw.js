import { NavigationRoute, registerRoute } from "workbox-routing";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { CacheFirst, StaleWhileRevalidate } from "workbox-strategies";

// The offline app shell only. Client sync 2: sync runs in the foreground (src/sync/engine.js); the
// worker's background sync (VITE_SYNC_ENDPOINT, syncStatus markers) was removed.

// Every file of the build. All of them are kept on every phone, except the ones marked onDemand (scripts/on-demand-files.mjs:
// the spreadsheet library).
const files = self.__WB_MANIFEST;
precacheAndRoute(files.filter(({ onDemand }) => !onDemand));
cleanupOutdatedCaches();

// The spreadsheet library: kept from the first export, or before it when the page of a person who may export asks
// (KEEP_EXPORT_FILE, src/export/keepExportFile.js). Only this version's copy stays (activate, below).
const EXPORT_CACHE = "storekeeper-export-file";
const exportFiles = files.filter(({ onDemand }) => onDemand).map(({ url }) => new URL(url, self.location.origin).href);
registerRoute(
  ({ url }) => exportFiles.includes(url.href),
  new CacheFirst({ cacheName: EXPORT_CACHE, matchOptions: { ignoreVary: true }, plugins: [new CacheableResponsePlugin({ statuses: [200] })] })
);

let keeping = null;
// Fetches what is not here yet, once, without running it. No network: nothing is kept, and the next start asks again.
function keepExportFiles() {
  keeping ??= caches.open(EXPORT_CACHE)
    .then((cache) => Promise.all(exportFiles.map(async (url) => {
      if (!(await cache.match(url, { ignoreVary: true }))) await cache.add(url);
    })))
    .catch(() => {})
    .finally(() => { keeping = null; });
  return keeping;
}

async function dropOldExportFiles() {
  const cache = await caches.open(EXPORT_CACHE);
  const kept = await cache.keys();
  await Promise.all(kept.filter(({ url }) => !exportFiles.includes(url)).map((request) => cache.delete(request, { ignoreVary: true })));
}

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
// which reloaded the page in the middle of a sale and lost the draft. SKIP_WAITING below is sent only
// by a tap on Update now on Home (rules_global.new_version_message). Until then the old one keeps all its files, so a screen the open
// page asks for late (src/pos/lazyScreens.jsx) still comes, of the same version (tests/appUpdateEdge.test.js).
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
  event.waitUntil(dropOldExportFiles());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
  // How many windows of the app are open, also those of an older version: asked of a waiting worker (src/pos/newVersion.js).
  if (event.data?.type === "COUNT_WINDOWS") {
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(({ length }) => event.ports[0].postMessage(length)));
  }
  if (event.data?.type === "KEEP_EXPORT_FILE") event.waitUntil(keepExportFiles());
});
