// rules_global.view_only_owner points 6 and 8: the shops of the owner who may only look load by themselves. Fetched
// only for him (PosApp.jsx, signInFlow.js, startUp.js); an owner and a salesperson keep their own way (join.js,
// combinedRefresh.js).
// - One run at a time over the shops of his session, the open one first, one shop after another: a shop that is
//   missing or half loaded is loaded or continued, any other is pulled. A shop that fails does not stop the others and
//   is tried again at the next run. A run starts when Home opens, when the app comes back to the front, when the
//   network is back and every 10 minutes while the app is visible.
// - After every refresh of the session: a shop no longer in it loses its copy, a new one is loaded.
// - The profit switch: a copy loaded with view_profit when the session has it no longer (or the other way round), or
//   before the owner last moved the switch (profitSwitchAt in the session, when the server sends it), is emptied and loaded anew, only after the server has answered for that shop. (The profit itself hides at once: every
//   screen asks can("view_profit").) A copy that holds something unsent, left from an earlier role, is never emptied
//   or removed.
import Dexie from "dexie";
import { appDb } from "../db/appDb.js";
import { shopDatabaseName } from "../db/db.js";
import { shopAccount } from "../db/shopAccounts.js";
import { copyExists, emptyCopy, forgetCopy, holdsUnsent, loadCopies, markCopy, withCopy } from "../db/viewerCopies.js";
import { createShop, currentShopId, deleteShop, isParked, lastUsedShop, listShops, openShop } from "../db/shops.js";
import { holdShop } from "./accessLost.js";
import { getAuthState, loadSessionShops, subscribeAuth, syncTransport } from "./auth.js";
import { oneAtATime, startCombinedRefresh } from "./combinedRefresh.js";
import { startShopSync } from "./engine.js";
import { joinShop } from "./join.js";
import { callServer, readSyncState } from "./push.js";
import { isViewerAccount, isViewerSession, planFor } from "./role.js";
import { afterSignIn, heldRecoveryCode, setStartRoute } from "./signInFlow.js";
import { PULL_VISIBLE_INTERVAL_MS } from "./syncPolicy.js";
import { bringChanges, bringViewerEvents, forgetViewerEvents } from "./viewerChanges.js";

// What the screens follow. work: { [shopId]: "loading" | "updating" | "failed" }; reads goes up when a copy has
// changed, so the figures are read again.
let state = { work: {}, reads: 0 };
const listeners = new Set();

export const viewerShopsState = () => state;
export function subscribeViewerShops(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function show(shopId, work, changed = false) {
  const { [shopId]: _old, ...others } = state.work;
  state = { work: work ? { ...others, [shopId]: work } : others, reads: state.reads + (changed ? 1 : 0) };
  for (const listener of listeners) listener();
}

const online = () => typeof navigator === "undefined" || navigator.onLine !== false;
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
const sessionShopIds = () => (isViewerSession() ? getAuthState().shopIds.filter((id) => typeof id === "string" && id) : []);

// Does the session give a right in this shop? (can() is about the open shop.)
const hasRight = (shopId, name) => planFor({ auth: getAuthState(), shopId, account: shopAccount(shopId) }).capabilities.includes(name);
const seesProfit = (shopId) => hasRight(shopId, "view_profit");

// The mark of a copy loaded now: with the right or without it, and when the owner last moved the switch. The time tells a
// switch that went off and on again between two refreshes. A session without it (an older server): the right alone
// decides, and a time marked before stays.
const markNow = (shopId) => {
  const { profitSwitchAt } = getAuthState();
  return { profit: seesProfit(shopId), ...(profitSwitchAt !== undefined && { profitSwitchAt }) };
};
const fitsNow = (shopId, copy) => Object.entries(markNow(shopId)).every(([name, value]) => copy?.[name] === value);

// Is everything of the shop on this phone? copy: its mark; none is a copy from before the marks.
const isWhole = (row, copy) => Boolean(row) && copy?.done !== false;

// The copy fits the right the session has now, or is emptied so that it can be loaded with it. true: go on.
async function fitToRight(shopId, { fetchPage }) {
  const fits = async () => fitsNow(shopId, (await loadCopies())[shopId]);
  if (!(await copyExists(shopId))) {
    await markCopy(shopId, { ...markNow(shopId), done: false });
    return true;
  }
  if (await fits()) return true;
  if (await withCopy(shopId, holdsUnsent)) return false;
  show(shopId, "loading");
  // The server first: without it he keeps what is on the phone. Asking may refresh the session too, so look again.
  await callServer(fetchPage, { shopId, since: 0, limit: 1 });
  if (await fits()) return true;
  const empty = async () => {
    // In this order a stop halfway empties it again and never takes a half emptied copy for a whole one.
    await markCopy(shopId, { profit: null, done: false });
    if (!(await withCopy(shopId, emptyCopy))) return false;
    await markCopy(shopId, markNow(shopId));
    return true;
  };
  const emptied = await (currentShopId() === shopId ? startShopSync(shopId).alone(empty) : oneAtATime(empty));
  show(shopId, "loading", true);
  return emptied;
}

// The open shop is pulled by its own engine, never by a second one; a pull that just ended counts.
const JUST_NOW_MS = 10_000;
async function pullOpenShop(shopId, since) {
  const engine = startShopSync(shopId);
  await engine.idle();
  if (engine.getStatus().lastSyncedAt >= since) return;
  const { error, skipped } = (await engine.run("foreground")) ?? {};
  if (error || skipped) throw error ?? new Error(`Not pulled: ${skipped}.`);
}

async function pullOtherShop(shopId) {
  let failed = false;
  await startCombinedRefresh([shopId], { openId: currentShopId(), onShop: (_id, status) => { failed = status === "failed"; } }).done;
  if (failed) throw new Error("Not pulled.");
}

// One shop, loaded or brought up to date; asked for twice at once, it is done once. onlyLoad: a whole one is left as it is.
const underWay = new Map();
function bringShop(shopId, options) {
  if (!underWay.has(shopId)) underWay.set(shopId, bringOnce(shopId, options).finally(() => underWay.delete(shopId)));
  return underWay.get(shopId);
}

async function bringOnce(shopId, { onlyLoad = false, startedAt = Date.now(), fetchPage = syncTransport.fetchPage } = {}) {
  const row = await appDb.shops.get(shopId);
  const copy = (await loadCopies())[shopId];
  const matched = fitsNow(shopId, copy);
  const whole = isWhole(row, copy);
  if (onlyLoad && matched && whole) return false;
  show(shopId, whole ? "updating" : "loading");
  await fitToRight(shopId, { fetchPage });
  if (!row) await joinShop(shopId, { open: false, fetchPage });
  // A copy that was just emptied is pulled whatever the engine did a moment ago.
  else if (currentShopId() === shopId) await pullOpenShop(shopId, matched && whole ? startedAt - JUST_NOW_MS : Infinity);
  else await pullOtherShop(shopId);
  // A run of the pull ends at a number of pages: then the rest comes with the next one.
  if (!(await withCopy(shopId, readSyncState)).pullPending) await markCopy(shopId, { done: true });
  show(shopId, null, true);
  return true;
}

// The first shop after a sign-in: the sign-in screen waits for it and says when it fails.
async function loadFirstShop(shopId) {
  try {
    await bringShop(shopId);
  } catch (error) {
    show(shopId, "failed");
    throw error;
  }
}

// How another shop is opened (switchShop of shopSwitch.js), given by the app (PosApp.jsx): imported here it would be a file
// of its own in everybody's first load. Without it the open shop stays until the next run.
let openAnother = null;
export function setShopOpener(open) {
  openAnother = open;
}

const hasUnsent = async (shopId) => (await copyExists(shopId)) && withCopy(shopId, holdsUnsent);

// Everything of a shop off this phone, asked for only when nothing in it is unsent: a hold left from an earlier role
// (accessLost.js) then holds nothing. listed: it is in the phone's list of shops.
async function takeOff(shopId, listed) {
  if (listed) {
    await appDb.shops.update(shopId, { held: undefined });
    await deleteShop(shopId);
  } else await Dexie.delete(shopDatabaseName(shopId));
  await forgetCopy(shopId);
  show(shopId, null, true);
}

// The copies of shops that are no longer his. The open one is left first, for one he still has.
async function dropGoneShops(ids) {
  const { userId } = getAuthState();
  const copies = await loadCopies();
  const rows = (await listShops()).filter((row) => !isParked(row));
  const mine = rows.filter(({ id }) => id in copies || shopAccount(id)?.userId === userId).map(({ id }) => id);
  for (const shopId of new Set([...mine, ...Object.keys(copies)])) {
    if (ids.includes(shopId)) continue;
    if (currentShopId() === shopId) {
      const next = await lastUsedShop(rows.filter(({ id }) => ids.includes(id) && isWhole(true, copies[id])).map(({ id }) => id));
      if (next) await openAnother?.(next, heldRecoveryCode() ? { startRoute: "RecoveryCode" } : undefined);
      else await resumeFirstShop();
      if (currentShopId() === shopId) continue;
    }
    if (!(await hasUnsent(shopId))) await takeOff(shopId, mine.includes(shopId));
  }
}

/**
 * The owner removed him or blocked this phone (viewerLost.js): every copy of his leaves it, with what was changed in it.
 * One that holds something unsent stays and is held. When the open shop goes, another person's on this phone opens, else
 * an empty one as on a new phone.
 */
export async function leaveAllShops(userId, reason) {
  const loading = running;
  const [copies, rows] = await Promise.all([loadCopies(), listShops()]);
  const his = (id) => (shopAccount(id)?.userId ? shopAccount(id).userId === userId : id in copies);
  const listed = rows.filter((row) => !isParked(row) && his(row.id)).map(({ id }) => id);
  const gone = [];
  for (const shopId of new Set([...listed, ...Object.keys(copies).filter(his)])) {
    if (await hasUnsent(shopId)) await holdShop(shopId, { userId, reason });
    else gone.push(shopId);
  }
  if (gone.includes(currentShopId())) {
    const others = rows.filter((row) => !isParked(row) && !his(row.id)).map(({ id }) => id);
    await (openAnother ?? openShop)((await lastUsedShop(others)) ?? (await createShop("")).id);
  }
  for (const shopId of gone) {
    await takeOff(shopId, listed.includes(shopId)).catch((error) => console.warn("A shop could not be taken off this phone.", error?.message ?? error));
  }
  await forgetViewerEvents();
  // A shop that was loading meanwhile may have left a part of itself.
  if (loading) void loading.then(() => (isViewerSession() ? null : leaveAllShops(userId, reason))).catch(() => {});
}

async function pass({ onlyLoad }) {
  const startedAt = Date.now();
  const listed = sessionShopIds();
  // A sign-in that has not opened one of his shops yet loads the first itself (loadFirstShop).
  if (!listed.length) return;
  await dropGoneShops(listed).catch((error) => console.warn("A shop could not be taken off this phone.", error?.message ?? error));
  if (!listed.includes(currentShopId())) return;
  const brought = [];
  for (const shopId of [currentShopId(), ...listed.filter((id) => id !== currentShopId())]) {
    if (!online()) return;
    // The session may have changed while the shop before it was loading.
    if (!sessionShopIds().includes(shopId)) continue;
    try {
      if (await bringShop(shopId, { onlyLoad, startedAt })) brought.push(shopId);
    } catch (error) {
      console.warn(`Shop ${shopId} could not be loaded.`, error?.status ?? error?.message ?? error);
      show(shopId, "failed");
    }
  }
  // What was changed in them (viewerChanges.js), after the records of all: no figure waits for it, and it never fails.
  for (const shopId of brought) {
    if (!online() || !sessionShopIds().includes(shopId)) return;
    if (hasRight(shopId, "view_changes") && await bringChanges(shopId)) show(shopId, state.work[shopId] ?? null, true);
  }
  const [first] = brought;
  if (first && hasRight(first, "view_changes") && await bringViewerEvents()) show(first, state.work[first] ?? null, true);
}

let running = null;
let changed = false;

// One run; asked for while one is under way, it is that one. The session changed meanwhile: once more over the list,
// for the shops that are new, gone or loaded with another right.
export function runViewerShops({ onlyLoad = false } = {}) {
  if (running) {
    changed ||= onlyLoad;
    return running;
  }
  running = (async () => {
    try {
      for (let next = onlyLoad; ; next = true) {
        changed = false;
        await pass({ onlyLoad: next });
        if (!changed) return;
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

// What happens after his sign-in: he waits for one shop (point 8), the others load while he can already look. Asked for
// by the sign-in screen and by resumeFirstShop, perhaps at the same moment: it is done once, for both. A new recovery code
// (76) is shown once only, so while one is held the shop opens on that page, whoever of the two asked first.
let opening = null;
export function openFirstShop(reply, options) {
  opening ??= (async () => {
    const shopIds = reply?.shopIds ?? [];
    // The open one when it is his, else the shop used last on this phone, else the first.
    const first = shopIds.includes(currentShopId()) ? currentShopId() : await lastUsedShop(shopIds);
    const open = (shopId) => {
      if (heldRecoveryCode()) setStartRoute("RecoveryCode");
      return openShop(shopId);
    };
    return afterSignIn({ ...reply, shopIds: first ? [first] : [] }, { ...options, join: loadFirstShop, open });
  })().finally(() => { opening = null; });
  return opening;
}

// Closed while the first shop was loading: its sign-in goes on where it stopped (the app shows that it is loading).
export async function resumeFirstShop() {
  if (!isViewerSession() || !online()) return;
  const shopIds = sessionShopIds();
  if (!shopIds.length || shopIds.includes(currentShopId())) return;
  await openFirstShop({ shopIds }).catch((error) => console.warn("The first shop could not be loaded.", error?.message ?? error));
}

async function look() {
  if (!isViewerSession() || !visible()) return;
  await resumeFirstShop();
  await runViewerShops();
}

let started = false;
export function startViewerShops({ target = globalThis, page = target.document, timers = globalThis } = {}) {
  if (!started) {
    started = true;
    page?.addEventListener?.("visibilitychange", look);
    target.addEventListener?.("pageshow", look);
    target.addEventListener?.("online", look);
    timers.setInterval(look, PULL_VISIBLE_INTERVAL_MS)?.unref?.();
    // Not the sign-in itself: nobody waits for it here, and its first shop is loaded by signInFlow.js.
    subscribeAuth((auth) => { if (isViewerSession(auth)) void runViewerShops({ onlyLoad: true }); });
  }
  return resumeFirstShop().then(() => runViewerShops());
}

/**
 * His shops, for a screen: { openId, shops: [{ id, name, whole, costless? }] } in the order of the session. whole:
 * everything of it is on this phone, so its figures count and it can be opened. costless: its copy was loaded without
 * the costs (the profit switch was off), so no profit comes from it. Signed out: the shops this phone holds for him.
 */
export async function loadViewerShops() {
  const [rows, copies, session] = await Promise.all([listShops(), loadCopies(), loadSessionShops().catch(() => [])]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const list = isViewerSession() ? session : rows.filter(({ id }) => isViewerAccount(shopAccount(id)));
  return {
    openId: currentShopId(),
    shops: list.map(({ id, name }) => ({ id, name: byId.get(id)?.name || name || "", whole: isWhole(byId.get(id), copies[id]), ...(copies[id]?.profit === false && { costless: true }) }))
  };
}
