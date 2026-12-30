// A new version of the app while it is open (rules_global.new_version_message). Its service worker waits until the app is
// closed (src/sw.js); this looks for one, says when it may be offered, and starts it after a tap on Update now. Nothing
// else reloads the app: a worker that takes over by itself (another window) changes nothing here.
import { saveRunning } from "../db/runTransactionWithTimeout.js";
import { OPEN_HOME } from "./openHomeOnce.js";
import { getSaleDraft } from "./saleDraft.js";
import { hasUnsavedInput } from "./unsavedInput.js";

export const LOOK_AGAIN_MS = 60 * 60 * 1000;
export const TAKE_OVER_MS = 10_000;
const ANSWER_MS = 3000;

// Whether a value of the draft was typed, chosen or received: an empty text, a 0, a mark (true) and an empty list are not.
function filled(value) {
  if (typeof value === "string") return /[^0.,\s]/.test(value);
  if (typeof value === "number") return value !== 0;
  return value !== null && typeof value === "object" && Object.values(value).some(filled);
}

// What a reload would lose. The sale in progress is in memory only (saleDraft.js), so with a basket, a typed amount, a
// chosen customer or level, a draft kept on Back or a MoMo payment marked as received the app is not reloaded.
export function somethingUnfinished(state, draft = getSaleDraft()) {
  // Who set the level, and the level of a line: nothing by themselves. The key of a kept draft names its task.
  const { saleLevelOrigin: _origin, saleLineLevels: _levels, keptDrafts = {}, ...sections } = draft;
  return filled(sections) || Object.values(keptDrafts).some((kept) => filled(kept?.draft)) || hasUnsavedInput(state);
}

function openHomeAfterReload() {
  try { sessionStorage.setItem(OPEN_HOME, "1"); } catch { /* No tab storage. */ }
}

// How many windows of the app are open, as the new worker counts them. No answer: 0, and nothing is offered.
function countWindows(worker, answerMs) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const done = (count) => {
      clearTimeout(timer);
      port1.close();
      resolve(count);
    };
    const timer = setTimeout(done, answerMs, 0);
    port1.onmessage = ({ data }) => done(data);
    worker.postMessage({ type: "COUNT_WINDOWS" }, [port2]);
  });
}

export function createNewVersion({
  page = globalThis.document,
  target = globalThis,
  container = globalThis.navigator?.serviceWorker,
  isOnline = () => navigator.onLine !== false,
  isSaving = saveRunning,
  now = () => Date.now(),
  openHome = openHomeAfterReload,
  reload = () => window.location.reload(),
  takeOverMs = TAKE_OVER_MS,
  answerMs = ANSWER_MS
} = {}) {
  let registration = null;
  let status = { ready: false, updating: false };
  let lastLook = 0;
  let turn = 0;
  // Update now was tapped, and a worker has taken over since.
  let asked = false;
  let tookOver = false;
  let onTakeOver = null;
  const listeners = new Set();

  function set(changes) {
    status = { ...status, ...changes };
    for (const listener of listeners) listener();
  }

  // A new version is ready: its worker is installed and waits, or it took over too late after a tap; and this is the only
  // window. A page with no worker of its own yet (the first visit) has no older version to leave.
  async function check() {
    const mine = turn += 1;
    const worker = registration?.waiting ?? (tookOver ? container.controller : null);
    const ready = Boolean(worker && container.controller) && await countWindows(worker, answerMs) === 1;
    if (mine === turn && ready !== status.ready) set({ ready });
    return ready;
  }

  // At most once an hour, only online, and never while a sale (or anything else) is being saved.
  function lookForOne() {
    if (!registration || !isOnline() || isSaving() || now() - lastLook < LOOK_AGAIN_MS) return;
    lastLook = now();
    registration.update().catch(() => {});
  }

  function follow() {
    registration.installing?.addEventListener("statechange", () => void check());
  }

  function start(found) {
    registration = found;
    // The browser looked when the app was opened.
    lastLook = now();
    follow();
    registration.addEventListener("updatefound", follow);
    container.addEventListener("controllerchange", () => {
      if (asked) tookOver = true;
      onTakeOver?.(true);
      void check();
    });
    page.addEventListener("visibilitychange", () => {
      if (page.visibilityState === "hidden") return;
      void check();
      lookForOne();
    });
    target.addEventListener("focus", () => void check());
    void check();
  }

  // The tap on Update now. mayReload: Home is still open and nothing is unfinished; asked again after the worker took over,
  // because a sale can be started meanwhile. Not taken over in time: all stays as it was, and the message too.
  async function update(mayReload) {
    if (status.updating) return;
    set({ updating: true });
    const free = () => mayReload() && !isSaving();
    let started = false;
    try {
      if (!await check() || !free()) return;
      if (registration.waiting) {
        asked = true;
        const taken = await new Promise((resolve) => {
          const timer = setTimeout(resolve, takeOverMs, false);
          onTakeOver = (value) => { clearTimeout(timer); resolve(value); };
          registration.waiting.postMessage({ type: "SKIP_WAITING" });
        });
        onTakeOver = null;
        if (!taken || !free()) return;
      }
      started = true;
      openHome();
      reload();
    } finally {
      // Once the reload has started a second tap does nothing.
      if (!started) set({ updating: false });
    }
  }

  return {
    start,
    check,
    update,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
