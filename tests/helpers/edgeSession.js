// How withEdgeApp (edgeApp.js) starts the test browser, finds the app's page and talks to it. Every wait here ends:
// a browser or a page that never answers gives "timed out waiting for ...", never a hang.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits for a slow machine (the full suite starts many browsers): the browser start (DevTools port and page
// target) and the seeded app get more time than the 20s default; the browser start is tried twice.
export const LAUNCH_WAIT_MS = 45_000;
export const SEED_WAIT_MS = 60_000;
// One question to the browser or the page that can be asked again.
export const REQUEST_WAIT_MS = 5_000;
// One call a test makes itself (app.send, app.evaluate): longer than the longest wait a test runs inside the page (120s).
const TEST_CALL_WAIT_MS = 180_000;

// A new, empty folder for the browser of one withEdgeApp call: never a person's own profile.
export const newBrowserFolder = () => mkdtempSync(join(tmpdir(), "edge-app-"));

// --disable-sync: no sync of browsing data (Chromium's switches::kDisableSync).
export function launchOptions(dir, attempt = 1) {
  const profile = join(dir, `profile${attempt}`);
  return { profile, args: ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-sync", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"] };
}

const NO_ANSWER = Symbol("no answer");
async function answerWithin(answer, ms, { keepAlive = true } = {}) {
  let timer;
  try {
    return await Promise.race([answer, new Promise((resolve) => {
      timer = setTimeout(resolve, ms, NO_ANSWER);
      if (!keepAlive) timer.unref();
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Asks `check` again and again until it gives a value. The clock also stops a check that never answers; such a check is
// not asked a second time, because it may be a click. `pages` adds the pages the browser has open to the message.
export async function waitFor(check, what, ms = 20_000, { requestMs = REQUEST_WAIT_MS, pages = async () => "" } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await answerWithin(Promise.resolve().then(check), Math.max(end - Date.now(), requestMs));
    if (value !== NO_ANSWER && value) return value;
    if (value === NO_ANSWER || Date.now() > end) throw new Error(`timed out waiting for ${what}${await pages()}`);
    await sleep(100);
  }
}

async function askBrowser(port, path, ms, method = "GET") {
  try {
    return await (await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: AbortSignal.timeout(ms) })).json();
  } catch {
    return null;
  }
}

const originOf = (address) => { try { return new URL(address).origin; } catch { return null; } };

// The page of the app among the browser's pages: the one on the test server, wherever it is in the list.
export const pickAppPage = (list, address) => list.find((target) => target.type === "page" && originOf(target.url) === originOf(address)) ?? null;

// Address and title of every open page, without query strings (an untitled page has its address as title).
export async function openPages(port, ms = REQUEST_WAIT_MS) {
  const list = await askBrowser(port, "/json/list", ms);
  if (!Array.isArray(list)) return " (the browser did not list its pages)";
  const plain = (text) => String(text ?? "").replace(/^data:.*/s, "data:").split(/[?#]/)[0];
  const pages = list.filter((target) => target.type === "page").map((target) => `${plain(target.url)} "${plain(target.title)}"`);
  return ` (pages open in the browser: ${pages.join(", ") || "none"})`;
}

// The page on the test server; when the browser has none, `address` is opened in a new page.
export function findAppPage({ port, address, ms = LAUNCH_WAIT_MS, requestMs = REQUEST_WAIT_MS }) {
  return waitFor(async () => {
    const list = await askBrowser(port, "/json/list", requestMs);
    if (!Array.isArray(list) || !list.some((target) => target.type === "page")) return null;
    const page = pickAppPage(list, address) ?? await askBrowser(port, `/json/new?${encodeURIComponent(address)}`, requestMs, "PUT");
    return page?.webSocketDebuggerUrl ? page : null;
  }, "a page target", ms, { requestMs, pages: () => openPages(port, requestMs) });
}

async function openSocket(url, ms) {
  const socket = new WebSocket(url);
  const opened = await answerWithin(new Promise((resolve, reject) => {
    socket.onopen = () => resolve(true);
    socket.onerror = () => reject(new Error("the page refused the connection"));
  }), ms);
  if (opened !== NO_ANSWER) return socket;
  socket.close();
  return null;
}

class NoAnswer extends Error {}

// The connection to one page. `load` sends its commands once each and then asks `ready` until it is true, all on one clock.
export async function connectPage({ page, port, ms = LAUNCH_WAIT_MS, requestMs = REQUEST_WAIT_MS }) {
  const pages = () => openPages(port, requestMs);
  const wait = (check, what, limit) => waitFor(check, what, limit, { requestMs, pages });
  const socket = await wait(() => openSocket(page.webSocketDebuggerUrl, requestMs), "the connection to the page", ms);
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(`${data.error.message}`));
      else resolve(data.result);
    }
  };
  const request = async (method, params, limit) => {
    nextId += 1;
    const id = nextId;
    // The open connection keeps the test alive while it waits; once that is closed, a call nobody waits for any more must not.
    const answer = await answerWithin(new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    }), limit, { keepAlive: false });
    if (answer !== NO_ANSWER) return answer;
    pending.delete(id);
    throw new NoAnswer(`timed out waiting for an answer to ${method}`);
  };
  const run = async (expression, limit) => {
    const result = await request("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, limit);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const withPages = async (error) => { throw error instanceof NoAnswer ? new Error(`${error.message}${await pages()}`) : error; };
  const send = (method, params = {}, limit = TEST_CALL_WAIT_MS) => request(method, params, limit).catch(withPages);
  const evaluate = (expression, limit = TEST_CALL_WAIT_MS) => run(expression, limit).catch(withPages);
  // A question that changes nothing: no answer in time means "not yet", and it is asked again.
  const peek = (expression) => run(expression, requestMs).catch((error) => { if (error instanceof NoAnswer) return false; throw error; });
  const load = async (commands, ready, what, limit = SEED_WAIT_MS) => {
    const end = Date.now() + limit;
    const left = () => Math.max(end - Date.now(), 1);
    for (const [method, params = {}] of commands) {
      try {
        await request(method, params, left());
      } catch (error) {
        if (error instanceof NoAnswer) throw new Error(`timed out waiting for ${what}${await pages()}`);
        throw error;
      }
    }
    await wait(() => ready(peek), what, left());
  };
  return { send, evaluate, waitFor: wait, load, disconnect: () => { try { socket.close(); } catch { /* already closed */ } } };
}
