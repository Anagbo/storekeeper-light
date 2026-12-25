// The real production build (vite build, with its chunks and its service worker) for a real-Edge test: buildApp() builds
// it once in a temp folder of its own (dist is not touched), and createSite() serves it as the web does (gzip, ETag),
// also slowly, not at all (no network), or with some files missing. Used with withEdgeApp({ site }).
// No .env file reaches the pages: the build looks for one in an empty folder.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const root = fileURLToPath(new URL("../..", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2"
};
const PACKED = new Set([".html", ".js", ".css", ".json", ".svg"]);

// The files of the build: a Map of path ("/assets/x.js") → Buffer.
export async function buildApp() {
  const dir = mkdtempSync(join(tmpdir(), "built-app-"));
  try {
    const outDir = join(dir, "dist");
    const envDir = join(dir, "no-env");
    mkdirSync(envDir);
    await build({ root, configFile: join(root, "vite.config.js"), envDir, logLevel: "error", build: { outDir, emptyOutDir: true } });
    return new Map(readdirSync(outDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.slice(outDir.length).replaceAll("\\", "/"), readFileSync(path)]));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

// The same app as a new version: every script has another name, in every file that names it, and the worker's list says that
// index.html is new. So a page of the first version asks for files this one does not have, and the other way round.
export function nextVersion(files) {
  const names = [...files.keys()].filter((path) => /^\/assets\/.+\.js$/.test(path)).map((path) => path.slice("/assets/".length));
  const renamed = new Map(names.map((name) => [name, name.replace(/-([\w-]{8})\.js$/, (_, hash) => `-v2${hash.slice(2)}.js`)]));
  const rename = (text) => names.reduce((all, name) => all.replaceAll(name, renamed.get(name)), text);
  return new Map([...files].map(([path, body]) => {
    if (!PACKED.has(extname(path))) return [path, body];
    const text = rename(body.toString("utf8"));
    return [rename(path), Buffer.from(path === "/sw.js" ? text.replace(/"revision":"[^"]+",("url":"index\.html")/, `"revision":"version-2",$1`) : text)];
  }));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PART = 16_384;

// site.offline: every request fails, as with no network. site.slow = { latency, bytesPerMs }: one line shared by all the
// requests, the page's and the service worker's (the browser's own slowdown does not reach a service worker).
// site.missing: (path) => true for a file the server does not have. site.requests: the paths asked for.
export function createSite(files) {
  let lineFree = 0;
  const answers = new Map();
  const site = {
    files,
    offline: false,
    slow: null,
    missing: () => false,
    requests: [],
    async handle(request, response) {
      const { pathname } = new URL(request.url, "http://localhost");
      const path = pathname === "/" ? "/index.html" : pathname;
      if (site.offline) {
        request.socket.destroy();
        return;
      }
      site.requests.push(path);
      if (site.slow) await sleep(site.slow.latency);
      const file = site.files.get(path);
      if (!file || site.missing(path)) {
        response.writeHead(404, { "content-type": "text/plain" }).end("not found");
        return;
      }
      const type = extname(path);
      if (!answers.has(file)) answers.set(file, { body: PACKED.has(type) ? gzipSync(file) : file, etag: `"${createHash("sha1").update(file).digest("hex")}"` });
      const { body, etag } = answers.get(file);
      const headers = { etag, "cache-control": "public, max-age=0, must-revalidate" };
      if (request.headers["if-none-match"] === etag) {
        response.writeHead(304, headers).end();
        return;
      }
      response.writeHead(200, { ...headers, "content-type": TYPES[type] ?? "application/octet-stream", "content-length": body.length, ...(PACKED.has(type) && { "content-encoding": "gzip" }) });
      if (!site.slow) {
        response.end(body);
        return;
      }
      for (let at = 0; at < body.length; at += PART) {
        const part = body.subarray(at, at + PART);
        lineFree = Math.max(lineFree, performance.now()) + part.length / site.slow.bytesPerMs;
        await sleep(Math.max(0, lineFree - performance.now()));
        response.write(part);
      }
      response.end();
    }
  };
  return site;
}

// Where the service worker stands, as plain data: no query string, no storage. It runs in the page, so it uses nothing from outside.
export function workerReport({ controller, registration, address, readyState, onLine, seconds }) {
  const { origin, pathname, search } = new URL(address);
  const stateOf = (worker) => worker?.state ?? "none";
  return {
    controller: Boolean(controller),
    registration: Boolean(registration),
    installing: stateOf(registration?.installing),
    waiting: stateOf(registration?.waiting),
    active: stateOf(registration?.active),
    address: origin + pathname,
    queryString: search ? "yes" : "no",
    readyState,
    onLine,
    seconds
  };
}

// Waits (in the page) until the service worker has every file of its list and answers for the page. After `ms` it fails and
// says where the worker stands (app.evaluate makes that the error of the test).
export const workerReady = (ms) => `(() => {
  const start = performance.now();
  const ready = navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller ? true : new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(true), { once: true })));
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(async () => {
      const seconds = Math.round((performance.now() - start) / 100) / 10;
      // The question about the registration may stay without an answer too.
      const registration = await Promise.race([navigator.serviceWorker.getRegistration().catch(() => null), new Promise((resolve) => setTimeout(resolve, 2000, null))]);
      const report = (${workerReport})({ controller: navigator.serviceWorker.controller, registration, address: location.href, readyState: document.readyState, onLine: navigator.onLine, seconds });
      reject(new Error("the service worker did not take over the page: " + JSON.stringify(report)));
    }, ${ms});
  });
  return Promise.race([ready, late]).finally(() => clearTimeout(timer));
})()`;
export const WORKER_READY = workerReady(30_000);
