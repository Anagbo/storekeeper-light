// Client sync 2, step 2: the sign-in client for the server's /v1/auth and /v1/devices endpoints
// (docs/handoff/auth.md). No screens. The access token lives in memory only; the refresh token and
// the session details live in the app database (device layer, appDb.meta "auth"), next to the device
// id (getDevice). Every refresh and logout sends the deviceId (the server's 2-minute grace window
// needs it). A refresh answered with 401 means the sign-in is over: the state becomes signedOut,
// sync pauses, selling goes on offline. needsRecoveryCode from owner session replies is kept in state.
// Request and reply shapes are exactly the server's contract (tests/fixtures/contract/auth/). Phone
// numbers go to the server only in the international form (+233…), made from the local form with the
// shop's country; a number that cannot be converted is refused here (invalid_phone) and never sent.
import Dexie from "dexie";
import { appDb, getDevice } from "../db/appDb.js";
import { keepReceiptIdentity } from "../db/receiptNumber.js";
import { rememberOwner } from "../db/rememberedOwner.js";
import { forgetShopAccounts, rememberShopAccounts } from "../db/shopAccounts.js";
import { shopsOpenedBySomeoneElse } from "../db/shopOpener.js";
import { currentShopCountry } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { forgetPalette } from "../theme/rememberedPalette.js";
import { planFromReply } from "./capabilities.js";
import { clearOnFreshSignIn } from "./ownerLock.js";
import { noteJustSignedOut } from "./signInNotice.js";

const AUTH_KEY = "auth";
// The server needs 1 to 100 characters; used when the caller has no name for this phone.
export const DEFAULT_DEVICE_NAME = "StoreKeeper phone";
// An address typed in on this device beats the build's VITE_API_URL.
export const API_URL_SETTING_KEY = "syncApiUrl";
// Refresh a little before the 15-minute access token ends.
const EXPIRY_MARGIN_MS = 60_000;

export class ApiError extends Error {
  constructor(status, code, body = null) {
    super(`The server answered ${status}${code ? ` (${code})` : ""}.`);
    this.name = "ApiError";
    this.status = status;
    this.code = code ?? "";
    this.body = body;
  }
}

// --- State ---

let accessToken = null;
let accessExpiresAt = 0;
// capabilities, limits, planCapabilities and planId: the plan part of the last session reply
// (src/sync/capabilities.js); capabilities null = not sent (the role decides), planCapabilities null =
// not sent (planAllows says no). Kept through sign-out, like the role.
const NO_SESSION = Object.freeze({ state: "signedOut", userId: null, role: null, shopIds: [], needsRecoveryCode: false, phone: "", name: "", capabilities: null, limits: {}, planCapabilities: null, planId: null });
let state = { ...NO_SESSION };
let loaded = null;
let refreshing = null;
const listeners = new Set();
let fetchImpl = (...args) => globalThis.fetch(...args);

function emit(source) {
  for (const listener of listeners) listener(state, source);
}

export function getAuthState() {
  return state;
}

export function subscribeAuth(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Tests and the e2e script: the transport (a fetch-like function) and a clean start.
export function setAuthFetch(fn) {
  fetchImpl = fn;
}

export function resetAuthMemory() {
  accessToken = null;
  accessExpiresAt = 0;
  loaded = null;
  refreshing = null;
  forgetShopAccounts();
  state = { ...NO_SESSION };
}

// The stored sign-in, read once per app start: with a refresh token the device counts as signed in
// (the access token comes with the first refresh).
export function loadAuth() {
  loaded ??= appDb.meta.get(AUTH_KEY).then((stored) => {
    if (stored?.refreshToken) {
      state = {
        state: "signedIn",
        userId: stored.userId ?? null,
        role: stored.role ?? null,
        shopIds: stored.shopIds ?? [],
        needsRecoveryCode: Boolean(stored.needsRecoveryCode),
        phone: stored.phone ?? "",
        name: stored.name ?? "",
        ...planFromReply(stored)
      };
      emit("storage");
    }
    return state;
  });
  return loaded;
}

// --- Server address ---

function isLocalApiHost(hostname) {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return false;
  const [first, second] = hostname.split(".").map(Number);
  return first === 127 || first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

export async function getApiUrl() {
  const override = (await appDb.settings.get(API_URL_SETTING_KEY))?.value;
  const configured = (typeof override === "string" && override.trim()) || import.meta.env?.VITE_API_URL || "";
  const url = String(configured).trim().replace(/\/+$/, "");
  if (url && import.meta.env?.PROD) {
    let address;
    try {
      address = new URL(url);
    } catch {
      return "";
    }
    if (address.protocol !== "https:" &&
      !(address.protocol === "http:" && isLocalApiHost(address.hostname))) return "";
  }
  return url;
}

export async function setApiUrl(url) {
  const clean = String(url ?? "").trim();
  if (clean) await appDb.settings.put({ key: API_URL_SETTING_KEY, value: clean });
  else await appDb.settings.delete(API_URL_SETTING_KEY);
}

// --- Errors ---

// What an auth error means for the person, from the server's codes (docs/handoff/auth.md). A locked
// user and a wrong PIN are the same answer on purpose (wrongPhoneOrPin: "or too many tries, wait 15
// minutes"). Any refresh 401 is signedOut. owner_only and a 403 without a body count as forbidden.
export function authErrorKind(error) {
  if (!(error instanceof ApiError)) return "offline";
  const { code, status } = error;
  if (code === "no_server_address") return "noServer";
  if (code === "invalid_credentials") return "wrongPhoneOrPin";
  if (code === "too_many_attempts") return "tooManyAttempts";
  // 503 busy (rules_global.server_busy): the server is hashing its limit of PINs; try again in a moment.
  if (code === "busy") return "busy";
  if (code === "device_revoked") return "deviceRevoked";
  if (code === "pin_change_required") return "pinChangeRequired";
  if (code === "invalid_refresh" || code === "signed_out") return "signedOut";
  if (code === "registration_failed" || code === "shop_exists" || code === "phone_in_use" || code === "user_id_taken") return "alreadyExists";
  if (code === "shop_not_registered") return "shopNotRegistered";
  if (code.startsWith("invalid_")) return "invalidField";
  if (code === "forbidden" || code === "owner_only" || status === 403) return "forbidden";
  if (code === "unauthorized" || status === 401) return "unauthorized";
  if (code === "not_found" || status === 404) return "notFound";
  return "serverError";
}

// --- Requests ---

// The international number the server takes, or a local refusal (nothing is sent).
function authPhone(phone, country) {
  const international = toInternationalPhone(phone, country ?? currentShopCountry());
  if (!international) throw new ApiError(0, "invalid_phone");
  return international;
}

function deviceNameOf(deviceName) {
  const name = typeof deviceName === "string" ? deviceName.trim() : "";
  return (name || DEFAULT_DEVICE_NAME).slice(0, 100);
}

async function request(path, { method = "POST", body, token, signal } = {}) {
  const base = await getApiUrl();
  if (!base) throw new ApiError(0, "no_server_address");
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetchImpl(`${base}/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) throw new ApiError(response.status, typeof json?.error === "string" ? json.error : "", json);
  return json;
}

// What is kept for each shop of a session (src/db/shopAccounts.js): who, the role and, when the reply
// sent capabilities, the plan part.
function accountOf({ userId, role, capabilities = null, limits = {}, planCapabilities = null, planId = null }) {
  return Array.isArray(capabilities) ? { userId, role, capabilities, limits, planCapabilities, planId } : { userId, role };
}

// The roles this version knows, told to the server at sign-in and at a change of PIN: it gives a viewer
// (rules_global.view_only_owner) no session on a phone that does not name his role. An older server ignores it.
export const KNOWN_ROLES = Object.freeze(["owner", "salesperson", "viewer"]);

// A Session reply as the contract has it: tokens and their ends, userId, role (a known one), shopIds.
function isSession(reply) {
  return (
    typeof reply?.accessToken === "string" && reply.accessToken !== "" &&
    typeof reply.refreshToken === "string" && reply.refreshToken !== "" &&
    Number.isSafeInteger(reply.accessExpiresAt) &&
    Number.isSafeInteger(reply.refreshExpiresAt) &&
    typeof reply.userId === "string" &&
    KNOWN_ROLES.includes(reply.role) &&
    Array.isArray(reply.shopIds)
  );
}

// The account's name in a session reply (top-level name, not shops[].name; up to 100 characters),
// or null when the reply carries none.
function replyName(reply) {
  const name = typeof reply?.name === "string" ? reply.name.trim() : null;
  return name !== null && name.length <= 100 ? name : null;
}

// A session reply (register, login, refresh, recover, change-pin): keeps the tokens and the session
// details. needsRecoveryCode comes with owner replies only (absent for a salesperson).
// A refresh passes refreshedFrom (the refresh token it sent): the kept session is read in the same
// transaction as the write, and when it no longer holds that token (signed out, or signed in again,
// while the request was out) the reply is an older copy and is not kept.
async function saveSession(reply, extra = {}) {
  if (!isSession(reply)) throw new ApiError(200, "no_tokens", reply);
  const { refreshedFrom, prepareResend, ...details } = extra;
  let next = null;
  let signedOutMeanwhile = false;
  await appDb.transaction("rw", appDb.meta, appDb.shops, async () => {
    const stored = (await appDb.meta.get(AUTH_KEY)) ?? {};
    if (refreshedFrom !== undefined && stored.refreshToken !== refreshedFrom) {
      signedOutMeanwhile = !stored.refreshToken;
      return;
    }
    next = sessionRecord(reply, details, stored);
    await appDb.meta.put(next);
    // rules_global.receipt_identity: this phone's letter and the shop code, per shop, from the reply.
    await keepReceiptIdentity(reply.shops);
    if (details.phone && next.role === "owner") {
      const shops = details.registeredShop ? [details.registeredShop] : await appDb.shops.bulkGet(next.shopIds);
      for (const shop of shops.filter(Boolean)) {
        const name = shop.name || reply.shops?.find(entry => entry.id === shop.id)?.name || "";
        await rememberOwner({ ...shop, name }, next);
      }
    }
    // A sign-in keeps the number with the account (src/db/shopAccounts.js); a refresh sends none.
    await rememberShopAccounts(next.shopIds, { ...accountOf(next), ...(details.phone && { phone: details.phone }) }, { replace: details.phone !== undefined });
    // Queue the restore in the shop database before committing or announcing this
    // session. A failed queue transaction aborts the pending device writes too.
    if (prepareResend) await Dexie.waitFor(prepareResend, Infinity);
  });
  if (signedOutMeanwhile) throw new ApiError(401, "signed_out");
  if (!next) return reply;
  accessToken = reply.accessToken;
  accessExpiresAt = reply.accessExpiresAt;
  state = {
    state: "signedIn", userId: next.userId, role: next.role, shopIds: next.shopIds, needsRecoveryCode: next.needsRecoveryCode, phone: next.phone, name: next.name,
    capabilities: next.capabilities, limits: next.limits, planCapabilities: next.planCapabilities, planId: next.planId
  };
  emit();
  return reply;
}

// The kept session after a reply. A refresh passes no phone: it is not a sign-in, so it never
// replaces the account kept for a shop (it only brings the same person's plan up to date there).
function sessionRecord(reply, extra, stored) {
  return {
    key: AUTH_KEY,
    refreshToken: reply.refreshToken,
    refreshExpiresAt: reply.refreshExpiresAt,
    userId: reply.userId,
    role: reply.role,
    shopIds: reply.shopIds,
    needsRecoveryCode: reply.role === "owner" && reply.needsRecoveryCode === true,
    phone: extra.phone ?? stored.phone ?? "",
    // rules_global.combined_money part 8: the server's names of the session's shops.
    shops: sessionShopNames(reply.shopIds, reply.shops, stored.userId === reply.userId ? stored.shops : null),
    // The signed-in person's name (Settings 47: Signed in as {name}), kept with the role: the reply's,
    // replaced on every sign-in and refresh; for a reply without one, the one typed for register-shop,
    // else the kept one while the phone is the same.
    name: replyName(reply) ?? extra.name ?? ((extra.phone ?? stored.phone) === stored.phone ? stored.name ?? "" : ""),
    // What the person may do now (role AND plan) and the plan's limits, replaced by every reply.
    ...planFromReply(reply)
  };
}

// rules_global.combined_money part 8: the session keeps the server's shop list ({ id, name }) so My money
// (33, All shops) can name a shop that is not on this phone. One entry per session shop id, the reply's
// name first; a reply without a name for a shop (a refresh may send none) keeps the one kept before.
function sessionShopNames(shopIds, replyShops, keptShops) {
  const named = (list) => new Map((Array.isArray(list) ? list : [])
    .filter((shop) => typeof shop?.id === "string" && typeof shop.name === "string" && shop.name.trim())
    .map((shop) => [shop.id, shop.name.trim().slice(0, 100)]));
  const given = named(replyShops);
  const kept = named(keptShops);
  return shopIds.filter((id) => typeof id === "string" && id).map((id) => ({ id, name: given.get(id) ?? kept.get(id) ?? "" }));
}

// The signed-in session's shops with their server names ([] when signed out or never kept).
export async function loadSessionShops() {
  const stored = await appDb.meta.get(AUTH_KEY);
  if (!stored?.refreshToken || !Array.isArray(stored.shops)) return [];
  return stored.shops.map((shop) => ({ id: shop.id, name: shop.name ?? "" }));
}

// The refusal of a person who is not the one this phone belongs to in one of the reply's shops.
export const PHONE_USED_BY_OTHER = "phone_used_by_other";

// A6 unlink: a refused sign-in's session is ended on the server with unlinkDevice (the server takes the
// person off this phone; the new PIN and recovery code stay). In the background: the refusal does not
// wait. Its refresh token lives only in this memory (never stored, logged or put on an error) until the
// call succeeds, the tries run out (an offline phone or an old server: silent), or the screen showing the
// refusal closes (dropPendingUnlinks).
const UNLINK_RETRY_DELAYS_MS = [2_000, 5_000];
let unlinkRetryDelays = UNLINK_RETRY_DELAYS_MS;
const pendingUnlinks = new Set();

// Tests: shorter waits between tries (null for the real ones).
export function setUnlinkRetryDelays(delays) {
  unlinkRetryDelays = delays ?? UNLINK_RETRY_DELAYS_MS;
}

export function dropPendingUnlinks() {
  for (const pending of pendingUnlinks) {
    clearTimeout(pending.timer);
    pending.refreshToken = null;
  }
  pendingUnlinks.clear();
}

function unlinkAfterRefusal(refreshToken) {
  const pending = { refreshToken, timer: null };
  const finish = () => {
    pending.refreshToken = null;
    pendingUnlinks.delete(pending);
  };
  const attempt = async (tries) => {
    pending.timer = null;
    if (!pending.refreshToken) return;
    try {
      await request("/auth/logout", { body: { refreshToken: pending.refreshToken, unlinkDevice: true } });
      finish();
    } catch {
      if (!pending.refreshToken) return;
      if (tries >= unlinkRetryDelays.length) return finish();
      pending.timer = setTimeout(() => attempt(tries + 1), unlinkRetryDelays[tries]);
      pending.timer?.unref?.();
    }
  };
  pendingUnlinks.add(pending);
  void attempt(0);
}

// A sign-in by an existing user (login, recover, change-pin; not sign-up, whose user id is this phone's
// own). Refused before anything is kept: the session just made is ended on the server with the phone
// link undone (unlinkAfterRefusal), and the sign-in before it, its tokens and all local data stay as
// they are.
// A refused recovery has already used the old recovery code on the server: the new one goes with the
// refusal (error.recoveryCode, 77 shows it on 76), in memory only and not enumerable, so it is in no
// log line or JSON of the error.
// A salesperson re-added after a server reset (src/sync/readdedAccount.js) is not someone else: the old id
// becomes an alias, the unsent sales are rewritten, then the session is kept (the account switch last).
async function saveSignIn(reply, phone) {
  const others = isSession(reply) ? await shopsOpenedBySomeoneElse(reply.shopIds, reply.userId) : [];
  // Loaded only here: it reaches the record writers, which subscribe to this module when they load.
  const readded = others.length ? await import("./readdedAccount.js") : null;
  if (readded && others.every((shopId) => readded.isReaddedSalesperson(shopId, reply, phone))) {
    for (const shopId of others) await readded.adoptReaddedAccount(shopId, reply.userId);
  } else if (others.length) {
    unlinkAfterRefusal(reply.refreshToken);
    const refusal = new ApiError(0, PHONE_USED_BY_OTHER);
    if (typeof reply.recoveryCode === "string" && reply.recoveryCode) {
      Object.defineProperty(refusal, "recoveryCode", { value: reply.recoveryCode, enumerable: false });
    }
    throw refusal;
  }
  await saveSession(reply, { phone });
  // rules_global.owner_lock points 2 and 6: only here (never in sign-out or a refresh) does a sign-in unlock the
  // phone, and only for the person who set the lock PIN. The session is kept already: a failure leaves the phone
  // locked and never loses the reply (a recovery's new code).
  try {
    await clearOnFreshSignIn(reply.userId);
  } catch (error) {
    console.warn("The owner lock could not be cleared.", error?.name);
  }
}

// The sign-in is over (refresh 401, logout, a revoked device): tokens gone, the phone number kept
// for the next sign-in. Local data is untouched.
async function endSession() {
  accessToken = null;
  accessExpiresAt = 0;
  // The kept session is read in the same transaction as the write, so a refresh saved meanwhile is
  // never written back over with an older copy.
  await appDb.transaction("rw", appDb.meta, async () => {
    const stored = await appDb.meta.get(AUTH_KEY);
    // A session from before the accounts were kept: keep who was signed in.
    if (stored?.userId) await rememberShopAccounts(stored.shopIds ?? [], accountOf({ ...planFromReply(stored), userId: stored.userId, role: stored.role ?? null }));
    await appDb.meta.put({ key: AUTH_KEY, phone: stored?.phone ?? "", name: stored?.name ?? "" });
  });
  state = { ...state, state: "signedOut", needsRecoveryCode: false };
  emit();
}

async function deviceBody() {
  const { deviceId } = await getDevice();
  return { deviceId };
}

// --- Endpoints ---

// POST /auth/register-shop: the user, the shop (its id made on this device), the owner membership and
// this device. name is the owner's name; country the shop's (default: the open shop's). userId is the
// shop's localOwnerActorId: the id already on its records becomes the owner's user id on the server
// (400 invalid_userId, 409 user_id_taken). Returns the reply (201, with the recovery code, shown once).
export async function registerShop({ name, userId, shopId, shopName, phone, pin, country = currentShopCountry(), deviceName }, { signal, prepareResend } = {}) {
  const international = authPhone(phone, country);
  const { deviceId } = await deviceBody();
  const reply = await request("/auth/register-shop", {
    signal,
    body: { phone: international, pin, name, userId, shopId, shopName, country, deviceId, deviceName: deviceNameOf(deviceName) }
  });
  if (prepareResend && (!isSession(reply) || reply.role !== "owner" || reply.userId !== userId || !reply.shopIds.includes(shopId))) {
    throw new ApiError(201, "invalid_session");
  }
  await saveSession(reply, { phone: international, name: String(name ?? "").trim(), registeredShop: { id: shopId, name: shopName, country }, prepareResend });
  return reply;
}

// POST /auth/login. 401 invalid_credentials (also a locked user), 403 pin_change_required (call
// changePin), 403 device_revoked, 429 too_many_attempts: see authErrorKind.
export async function login({ phone, pin, country, deviceName }) {
  const international = authPhone(phone, country);
  const { deviceId } = await deviceBody();
  const reply = await request("/auth/login", { body: { phone: international, pin, deviceId, deviceName: deviceNameOf(deviceName), knownRoles: KNOWN_ROLES } });
  await saveSignIn(reply, international);
  return reply;
}

// POST /auth/refresh with { refreshToken, deviceId }. One at a time: callers share the request in
// flight. 401 ends the sign-in (signedOut). Other failures (offline, 5xx) leave it as it is.
export function refresh() {
  refreshing ??= (async () => {
    await loadAuth();
    const stored = await appDb.meta.get(AUTH_KEY);
    if (!stored?.refreshToken) {
      await endSession();
      throw new ApiError(401, "signed_out");
    }
    try {
      return await saveSession(await request("/auth/refresh", { body: { refreshToken: stored.refreshToken, ...(await deviceBody()) } }), { refreshedFrom: stored.refreshToken });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) await endSession();
      throw error;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function logout({ unlinkDevice = false } = {}) {
  const stored = await appDb.meta.get(AUTH_KEY);
  try {
    if (stored?.refreshToken) await request("/auth/logout", { body: { refreshToken: stored.refreshToken, ...(await deviceBody()), unlinkDevice } });
  } finally {
    // The colours the next start would paint first (theme/rememberedPalette.js) go with the person who signs out.
    forgetPalette();
    await endSession();
    // Wiring 22: the app says "Signed out." Only here: a session that ends by itself says nothing.
    if (stored?.refreshToken) noteJustSignedOut();
  }
}

// Returns a Session with a new recoveryCode (shown once). Works while the PIN is locked.
export async function recoverOwnerPin({ phone, recoveryCode, newPin, country, deviceName }) {
  const international = authPhone(phone, country);
  const { deviceId } = await deviceBody();
  const reply = await request("/auth/recover-owner-pin", {
    body: { phone: international, recoveryCode, newPin, deviceId, deviceName: deviceNameOf(deviceName) }
  });
  await saveSignIn(reply, international);
  return reply;
}

// Ends the user's other sessions; this device is signed in with the Session it returns.
export async function changePin({ phone, pin, newPin, country, deviceName }) {
  const international = authPhone(phone, country);
  const { deviceId } = await deviceBody();
  const reply = await request("/auth/change-pin", {
    body: { phone: international, pin, newPin, deviceId, deviceName: deviceNameOf(deviceName), knownRoles: KNOWN_ROLES }
  });
  await saveSignIn(reply, international);
  return reply;
}

// A valid access token, refreshed when missing or about to end.
export async function getAccessToken() {
  await loadAuth();
  if (state.state !== "signedIn") throw new ApiError(401, "signed_out");
  if (!accessToken || Date.now() > accessExpiresAt - EXPIRY_MARGIN_MS) await refresh();
  return accessToken;
}

// A request with the bearer token; a 401 about the token refreshes once and tries again. A 401
// invalid_credentials is about the PIN in the body (new-recovery-code): no refresh, the caller shows it.
export async function authorizedRequest(path, options = {}) {
  try {
    return await request(path, { ...options, token: await getAccessToken() });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || error.code === "signed_out" || error.code === "invalid_credentials") throw error;
    await refresh();
    return request(path, { ...options, token: accessToken });
  }
}

export async function newRecoveryCode({ pin }) {
  const reply = await authorizedRequest("/auth/new-recovery-code", { body: { pin } });
  const stored = await appDb.meta.get(AUTH_KEY);
  if (stored) await appDb.meta.put({ ...stored, needsRecoveryCode: false });
  state = { ...state, needsRecoveryCode: false };
  emit();
  return reply;
}

export function listDevices() {
  return authorizedRequest("/devices", { method: "GET" });
}

// No request body; 200 with { endedSessionsFor, deviceBlocked }.
export function revokeDevice(deviceId) {
  return authorizedRequest(`/devices/${encodeURIComponent(deviceId)}/revoke`);
}

// Add a shop (86). 201 with { shopId, accessToken, accessExpiresAt, shopIds, shops }: the access token
// already covers the new shop and is used straight away (no refresh); the kept session's shopIds and
// the accounts of its shops follow the reply.
export async function addShop({ shopId, shopName, country = currentShopCountry() }) {
  const reply = await authorizedRequest("/shops", { body: { shopId, shopName, country } });
  await adoptShopsReply(reply);
  return reply;
}

async function adoptShopsReply(reply) {
  if (typeof reply?.accessToken === "string" && reply.accessToken && Number.isSafeInteger(reply.accessExpiresAt)) {
    accessToken = reply.accessToken;
    accessExpiresAt = reply.accessExpiresAt;
  }
  if (!Array.isArray(reply?.shopIds)) return;
  await appDb.transaction("rw", appDb.meta, async () => {
    const stored = await appDb.meta.get(AUTH_KEY);
    if (stored?.refreshToken) await appDb.meta.put({ ...stored, shopIds: reply.shopIds, shops: sessionShopNames(reply.shopIds, reply.shops, stored.shops) });
    await keepReceiptIdentity(reply.shops);
    if (state.userId) await rememberShopAccounts(reply.shopIds, accountOf(state));
  });
  state = { ...state, shopIds: reply.shopIds };
  emit();
}

// GET /shops/{shopId}/staff: 200 with [{ userId, name, phone, role, devices: [{ id, name, lastSeenAt,
// revokedAt }] }] (owner only).
export function listStaff(shopId) {
  return authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff`, { method: "GET" });
}

// 201 with { userId }. The salesperson's phone is sent in the international form.
export async function addStaff(shopId, { name, phone, tempPin, country }) {
  const international = authPhone(phone, country);
  return authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff`, { body: { name, phone: international, tempPin } });
}

// POST /shops/{shopId}/staff/{userId}/remove: 204, no body. The salesperson's phone is blocked for sync at
// once; the sales they already made stay.
export async function removeStaff(shopId, userId) {
  await authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff/${encodeURIComponent(userId)}/remove`);
}

// POST /shops/{shopId}/staff/{userId}/move with { toShopId }: 204, no body (83 Move to another shop). Both
// shops are the owner's; the salesperson's phone is blocked for sync in the old shop at once.
export async function moveStaff(shopId, userId, toShopId) {
  await authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff/${encodeURIComponent(userId)}/move`, { body: { toShopId } });
}

// 204, no body. Ends the salesperson's sessions.
export async function resetStaffPin(shopId, userId, { tempPin }) {
  await authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff/${encodeURIComponent(userId)}/reset-pin`, { body: { tempPin } });
}

// The transports push and pull take (src/sync/push.js send, src/sync/pull.js fetchPage).
export const syncTransport = Object.freeze({
  send: (body, { signal } = {}) => authorizedRequest("/sync/push", { body, signal }),
  fetchPage: ({ shopId, since, limit }, { signal } = {}) => {
    const query = new URLSearchParams({ shopId, since: String(since), limit: String(limit) });
    return authorizedRequest(`/sync/pull?${query}`, { method: "GET", signal });
  },
  // Shared phone (auth/device-sellers.json, auth/device-seller-pin.json): this phone's seller list in a
  // shop, and a seller PIN changed here, sent as a new salt and hash (the PIN never leaves the phone).
  fetchSellers: (shopId) => authorizedRequest(`/device/sellers?${new URLSearchParams({ shopId })}`, { method: "GET" }),
  sendSellerPin: (userId, body) => authorizedRequest(`/device/sellers/${encodeURIComponent(userId)}/pin`, { body })
});
