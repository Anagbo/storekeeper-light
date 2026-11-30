import { NavigationRoute, registerRoute } from "workbox-routing";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { StaleWhileRevalidate } from "workbox-strategies";

// The offline app shell only. Client sync 2: sync runs in the foreground (src/sync/engine.js); the
// worker's background sync (VITE_SYNC_ENDPOINT, syncStatus markers) was removed.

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
