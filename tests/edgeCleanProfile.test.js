// The test browser starts clean, takes the app's page and never waits for ever. No browser is started here: the launch
// options are read, and small local servers play the browser. (Slow tier because it reaches edgeApp.js.)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import test from "node:test";
import { workerReady, workerReport } from "./helpers/builtApp.js";
import { connectPage,findAppPage, launchOptions, newBrowserFolder } from "./helpers/edgeApp.js";

const APP = "http://127.0.0.1:5999/__start";
const QUICK = { ms: 600, requestMs: 100 };

// A server on a free port; `stop` also cuts the connections it never answered.
async function serve(t, answer) {
  const server = createServer(answer);
  const sockets = new Set();
  server.on("connection", (socket) => { sockets.add(socket); socket.on("error", () => {}); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => server.close(done));
  });
  return { server, port: server.address().port };
}

// A browser whose first page is a sync page and whose second page is the app; `opened` holds the pages it was asked to open.
async function fakeBrowser(t, { withApp = true } = {}) {
  const opened = [];
  const { server, port } = await serve(t, (request, response) => {
    const target = (id, url, title) => ({ id, type: "page", url, title, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/${id}` });
    response.setHeader("content-type", "application/json");
    if (request.url.startsWith("/json/new?")) {
      const url = decodeURIComponent(request.url.slice("/json/new?".length));
      opened.push([request.method, url]);
      response.end(JSON.stringify(target("new", url, "")));
      return;
    }
    response.end(JSON.stringify([
      target("sync", "edge://sync-confirmation/?token=secret#part", "Syncing your browsing data"),
      target("blank", "about:blank", "about:blank"),
      ...(withApp ? [target("app", APP, "")] : [])
    ]));
  });
  return { server, port, opened };
}

// Accepts the page connection. `reply(method)` true answers a command with an empty result; otherwise it stays silent.
function acceptPages(server, reply = () => false) {
  server.on("upgrade", (request, socket) => {
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on("data", (frame) => {
      if ((frame[0] & 15) !== 1) return;
      const length = frame[1] & 127;
      const start = length === 126 ? 4 : 2;
      const size = length === 126 ? frame.readUInt16BE(2) : length;
      const mask = frame.subarray(start, start + 4);
      const text = Buffer.from(frame.subarray(start + 4, start + 4 + size).map((byte, index) => byte ^ mask[index % 4])).toString();
      const { id, method } = JSON.parse(text);
      if (!reply(method)) return;
      const body = Buffer.from(JSON.stringify({ id, result: {} }));
      socket.write(Buffer.concat([Buffer.from([129, body.length]), body]));
    });
  });
}

const failure = async (promise) => {
  const start = Date.now();
  const error = await promise.then(() => null, (reason) => reason);
  assert.ok(error, "it must fail, not succeed");
  assert.ok(Date.now() - start < 5000, `it gave up after ${Date.now() - start}ms`);
  return error.message;
};

// WORKER_READY (builtApp.js): the report of a service worker that does not take over, with made-up registrations.
const PAGE = { address: "http://127.0.0.1:5999/shop?case=secret#part", readyState: "complete", onLine: true, seconds: 30 };
const REPORT = { controller: false, registration: true, installing: "none", waiting: "none", active: "none", address: "http://127.0.0.1:5999/shop", queryString: "yes", readyState: "complete", onLine: true, seconds: 30 };
for (const [name, given, expected] of [
  ["installing", { registration: { installing: { state: "installing" } } }, { installing: "installing" }],
  ["waiting beside an active one", { controller: {}, registration: { waiting: { state: "installed" }, active: { state: "activated" } } }, { controller: true, waiting: "installed", active: "activated" }],
  ["active without control of the page", { controller: null, registration: { active: { state: "activating" } } }, { active: "activating" }],
  ["registered without a worker", { registration: {} }, {}],
  ["not registered", {}, { registration: false }]
]) {
  test(`the service worker report: ${name}`, () => assert.deepEqual(workerReport({ ...PAGE, ...given }), { ...REPORT, ...expected }));
}

// The expression as the page runs it, with a made-up navigator.
const inPage = (serviceWorker, ms) => new Function("navigator", "location", "document", `return ${workerReady(ms)}`)({ serviceWorker, onLine: true }, { href: PAGE.address }, { readyState: "complete" });

test("the wait for the service worker: true when it takes over, at once or later; an error with the report when it never does", async () => {
  assert.equal(await inPage({ ready: Promise.resolve(), controller: {} }, 200), true);
  assert.equal(await inPage({ ready: Promise.resolve(), controller: null, addEventListener: (_, listener) => setTimeout(listener, 20) }, 200), true);
  const never = { ready: new Promise(() => {}), controller: null, getRegistration: async () => ({ installing: { state: "installing" } }) };
  await assert.rejects(inPage(never, 50), (error) => {
    const [, report] = /^the service worker did not take over the page: (.*)$/.exec(error.message);
    const { seconds, ...rest } = JSON.parse(report);
    assert.ok(seconds < 5);
    const { seconds: _, ...asked } = { ...REPORT, installing: "installing" };
    assert.deepEqual(rest, asked);
    return true;
  });
});

test("every run gets a new temporary profile and the three switches of a clean start", (t) => {
  const folders = [newBrowserFolder(), newBrowserFolder()];
  t.after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));
  const profiles = folders.map((folder) => {
    const { profile, args } = launchOptions(folder);
    for (const name of ["--no-first-run", "--no-default-browser-check", "--disable-sync"]) assert.ok(args.includes(name), `${name} is passed`);
    assert.deepEqual(args.filter((arg) => arg.startsWith("--user-data-dir")), [`--user-data-dir=${profile}`]);
    assert.ok(resolve(profile).startsWith(resolve(tmpdir()) + sep), "the profile is under the temp folder");
    const own = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Microsoft", "Edge", "User Data");
    assert.ok(!resolve(profile).toLowerCase().startsWith(resolve(own).toLowerCase()), "never a person's own Edge profile");
    return profile;
  });
  assert.notEqual(profiles[0], profiles[1]);
  assert.notEqual(launchOptions(folders[0], 1).profile, launchOptions(folders[0], 2).profile, "the second try starts clean too");
});

test("the app's page is taken, not the first page of the list", async (t) => {
  const { port, opened } = await fakeBrowser(t);
  const page = await findAppPage({ port, address: APP, ...QUICK });
  assert.equal(page.id, "app");
  assert.deepEqual(opened, []);
});

test("without a page of the app, its address is opened in a new page", async (t) => {
  const { port, opened } = await fakeBrowser(t, { withApp: false });
  const page = await findAppPage({ port, address: APP, ...QUICK });
  assert.equal(page.id, "new");
  assert.deepEqual(opened, [["PUT", APP]]);
});

test("a browser that accepts the connection and never answers ends in a timeout", async (t) => {
  const { port } = await serve(t, () => {});
  assert.match(await failure(findAppPage({ port, address: APP, ...QUICK })), /^timed out waiting for a page target/);
});

for (const [what, reply] of [["any command", () => false], ["the questions about the app", (method) => method === "Page.navigate"]]) {
  test(`a page that never answers ${what} ends in the timeout of the seeded app and names the open pages`, async (t) => {
    const { server, port } = await fakeBrowser(t);
    acceptPages(server, reply);
    const session = await connectPage({ page: await findAppPage({ port, address: APP, ...QUICK }), port, ...QUICK });
    t.after(session.disconnect);
    const message = await failure(session.load([["Page.navigate", { url: APP }]], (peek) => peek("true"), "the seeded app", QUICK.ms));
    assert.match(message, /^timed out waiting for the seeded app/);
    assert.ok(message.includes(`edge://sync-confirmation/ "Syncing your browsing data"`), message);
    assert.ok(message.includes(APP), message);
    assert.ok(!message.includes("secret"), "no query strings");
    assert.match(await failure(session.waitFor(() => session.evaluate("true"), "a control", QUICK.ms)), /^timed out waiting for a control/);
  });
}
