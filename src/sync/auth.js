// Client sync 2, step 2: the sign-in client for the server's /v1/auth and /v1/devices endpoints
// (docs/handoff/auth.md). No screens. The access token lives in memory only; the refresh token and
// the session details live in the app database (device layer, appDb.meta "auth"), next to the device
// id (getDevice). Every refresh and logout sends the deviceId (the server's 2-minute grace window
// needs it). A refresh answered with 401 means the sign-in is over: the state becomes signedOut,
// sync pauses, selling goes on offline. needsRecoveryCode from owner session replies is kept in state.
import { appDb, getDevice } from "../db/appDb.js";

const AUTH_KEY = "auth";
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
let state = { state: "signedOut", userId: null, role: null, shopIds: [], needsRecoveryCode: false, phone: "" };
let loaded = null;
let refreshing = null;
const listeners = new Set();
let fetchImpl = (...args) => globalThis.fetch(...args);

function emit() {
  for (const listener of listeners) listener(state);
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
  state = { state: "signedOut", userId: null, role: null, shopIds: [], needsRecoveryCode: false, phone: "" };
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
        phone: stored.phone ?? ""
      };
      emit();
    }
    return state;
  });
  return loaded;
}

// --- Server address ---

export async function getApiUrl() {
  const override = (await appDb.settings.get(API_URL_SETTING_KEY))?.value;
  const url = (typeof override === "string" && override.trim()) || import.meta.env?.VITE_API_URL || "";
  return String(url).trim().replace(/\/+$/, "");
}

export async function setApiUrl(url) {
  const clean = String(url ?? "").trim();
  if (clean) await appDb.settings.put({ key: API_URL_SETTING_KEY, value: clean });
  else await appDb.settings.delete(API_URL_SETTING_KEY);
}

// --- Requests ---

function base64UrlJson(part) {
  const text = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const decoded = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("binary");
  return JSON.parse(decodeURIComponent(escape(decoded)));
}

// The access token's end (its JWT exp), or 15 minutes from now when it cannot be read.
function expiryOf(token, now = Date.now()) {
  try {
    const exp = base64UrlJson(String(token).split(".")[1]).exp;
    if (Number.isFinite(exp)) return exp * 1000;
  } catch {
    // Not a readable JWT.
  }
  return now + 15 * 60_000;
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
  if (!response.ok) throw new ApiError(response.status, json?.error, json);
  return json;
}

const pick = (reply, camel, snake) => reply?.[camel] ?? reply?.[snake];

// A session reply (register, login, refresh, recover, change-pin): keeps the tokens and the session
// details. needsRecoveryCode is read from every owner session reply.
async function saveSession(reply, extra = {}) {
  const refreshToken = pick(reply, "refreshToken", "refresh_token");
  const token = pick(reply, "accessToken", "access_token");
  if (!token || !refreshToken) throw new ApiError(200, "no_tokens", reply);
  accessToken = token;
  accessExpiresAt = expiryOf(token);
  const stored = (await appDb.meta.get(AUTH_KEY)) ?? {};
  const role = reply.role ?? reply.user?.role ?? stored.role ?? null;
  const next = {
    key: AUTH_KEY,
    refreshToken,
    userId: reply.userId ?? reply.user?.id ?? stored.userId ?? null,
    role,
    shopIds: reply.shopIds ?? reply.user?.shopIds ?? stored.shopIds ?? [],
    needsRecoveryCode: role === "owner" ? Boolean(reply.needsRecoveryCode ?? stored.needsRecoveryCode) : false,
    phone: extra.phone ?? stored.phone ?? ""
  };
  await appDb.meta.put(next);
  state = { state: "signedIn", userId: next.userId, role: next.role, shopIds: next.shopIds, needsRecoveryCode: next.needsRecoveryCode, phone: next.phone };
  emit();
  return reply;
}

// The sign-in is over (refresh 401, logout, a revoked device): tokens gone, the phone number kept
// for the next sign-in. Local data is untouched.
async function endSession() {
  accessToken = null;
  accessExpiresAt = 0;
  const stored = await appDb.meta.get(AUTH_KEY);
  await appDb.meta.put({ key: AUTH_KEY, phone: stored?.phone ?? "" });
  state = { ...state, state: "signedOut", needsRecoveryCode: false };
  emit();
}

async function deviceBody() {
  const { deviceId } = await getDevice();
  return { deviceId };
}

// --- Endpoints ---

// POST /auth/register-shop: the user, the shop (its id made on this device), the owner membership and
// this device. Returns the reply (with the recovery code, shown once).
export async function registerShop({ shopId, shopName, ownerName, phone, pin, deviceName = "" }) {
  const reply = await request("/auth/register-shop", {
    body: { shopId, shopName, ownerName, phone, pin, deviceName, ...(await deviceBody()) }
  });
  await saveSession(reply, { phone });
  return reply;
}

export async function login({ phone, pin, deviceName = "" }) {
  const reply = await request("/auth/login", { body: { phone, pin, deviceName, ...(await deviceBody()) } });
  await saveSession(reply, { phone });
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
      return await saveSession(await request("/auth/refresh", { body: { refreshToken: stored.refreshToken, ...(await deviceBody()) } }));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) await endSession();
      throw error;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function logout() {
  const stored = await appDb.meta.get(AUTH_KEY);
  try {
    if (stored?.refreshToken) await request("/auth/logout", { body: { refreshToken: stored.refreshToken, ...(await deviceBody()) } });
  } finally {
    await endSession();
  }
}

export async function recoverOwnerPin({ phone, recoveryCode, newPin, deviceName = "" }) {
  const reply = await request("/auth/recover-owner-pin", { body: { phone, recoveryCode, newPin, deviceName, ...(await deviceBody()) } });
  await saveSession(reply, { phone });
  return reply;
}

// Ends the user's other sessions; when the reply carries tokens, this device is signed in with them.
export async function changePin({ phone, pin, newPin, deviceName = "" }) {
  const reply = await request("/auth/change-pin", { body: { phone, pin, newPin, deviceName, ...(await deviceBody()) } });
  if (pick(reply, "accessToken", "access_token")) await saveSession(reply, { phone });
  return reply;
}

// A valid access token, refreshed when missing or about to end.
export async function getAccessToken() {
  await loadAuth();
  if (state.state !== "signedIn") throw new ApiError(401, "signed_out");
  if (!accessToken || Date.now() > accessExpiresAt - EXPIRY_MARGIN_MS) await refresh();
  return accessToken;
}

// A request with the bearer token; a 401 refreshes once and tries again.
export async function authorizedRequest(path, options = {}) {
  try {
    return await request(path, { ...options, token: await getAccessToken() });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || error.code === "signed_out") throw error;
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

// 200 with { endedSessionsFor, deviceBlocked }.
export function revokeDevice(deviceId) {
  return authorizedRequest(`/devices/${encodeURIComponent(deviceId)}/revoke`, { body: {} });
}

export function addShop({ shopId, name }) {
  return authorizedRequest("/shops", { body: { shopId, name } });
}

export function addStaff(shopId, { name, phone, tempPin }) {
  return authorizedRequest(`/shops/${encodeURIComponent(shopId)}/staff`, { body: { name, phone, tempPin } });
}

// The transports push and pull take (src/sync/push.js send, src/sync/pull.js fetchPage).
export const syncTransport = Object.freeze({
  send: (body, { signal } = {}) => authorizedRequest("/sync/push", { body, signal }),
  fetchPage: ({ shopId, since, limit }, { signal } = {}) => {
    const query = new URLSearchParams({ shopId, since: String(since), limit: String(limit) });
    return authorizedRequest(`/sync/pull?${query}`, { method: "GET", signal });
  }
});
