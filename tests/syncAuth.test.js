import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb, getDevice } from "../src/db/appDb.js";
import {
  ApiError, authorizedRequest, getAccessToken, getApiUrl, getAuthState, listDevices, loadAuth, login, logout,
  newRecoveryCode, refresh, registerShop, resetAuthMemory, revokeDevice, setApiUrl, setAuthFetch, subscribeAuth, syncTransport
} from "../src/sync/auth.js";
import { installDevConsole } from "../src/sync/devConsole.js";

// Client sync 2, step 2: the sign-in client against a stub of the server's auth endpoints.

const URL = "http://localhost:8080";
let calls = [];
let routes = {};

function jwt(expSeconds) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: expSeconds })}.sig`;
}

function session(extra = {}) {
  return { accessToken: jwt(Math.floor(Date.now() / 1000) + 900), refreshToken: `r-${calls.length}`, userId: "u-1", role: "owner", shopIds: ["s-1"], needsRecoveryCode: false, ...extra };
}

function stubFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, body, authorization: init.headers.authorization });
    const route = routes[path.split("?")[0]];
    const [status, reply] = route ? await route(body, init) : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
  };
}

beforeEach(async () => {
  resetAuthMemory();
  await appDb.meta.clear();
  await appDb.settings.clear();
  calls = [];
  routes = {};
  setAuthFetch(stubFetch());
  await setApiUrl(`${URL}/`);
});
afterEach(() => resetAuthMemory());

test("auth: the server address is the device override (trailing slash removed), else none", async () => {
  assert.equal(await getApiUrl(), URL);
  await setApiUrl("");
  assert.equal(await getApiUrl(), "");
  await assert.rejects(login({ phone: "024", pin: "123456" }), (error) => error.code === "no_server_address");
});

test("auth: register-shop sends the device id, keeps the refresh token on the device and the access token in memory", async () => {
  const { deviceId } = await getDevice();
  routes["/v1/auth/register-shop"] = () => [200, session({ recoveryCode: "ABCD-EFGH", needsRecoveryCode: false })];
  const reply = await registerShop({ shopId: "s-1", shopName: "Ama Shop", ownerName: "Ama", phone: "0241234567", pin: "123456" });
  assert.equal(reply.recoveryCode, "ABCD-EFGH");
  assert.equal(calls[0].body.deviceId, deviceId);
  assert.equal(calls[0].body.shopId, "s-1");
  const stored = await appDb.meta.get("auth");
  assert.equal(stored.refreshToken, reply.refreshToken);
  assert.equal("accessToken" in stored, false, "the access token is never stored");
  assert.equal(getAuthState().state, "signedIn");
  assert.equal(getAuthState().role, "owner");
});

test("auth: every refresh sends the refresh token and the device id; callers share one refresh", async () => {
  const { deviceId } = await getDevice();
  routes["/v1/auth/login"] = () => [200, session({ accessToken: jwt(1) })];
  routes["/v1/auth/refresh"] = () => [200, session()];
  await login({ phone: "0241234567", pin: "123456" });
  const old = (await appDb.meta.get("auth")).refreshToken;
  await Promise.all([refresh(), refresh(), getAccessToken()]);
  const refreshes = calls.filter((call) => call.path === "/v1/auth/refresh");
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].body, { refreshToken: old, deviceId });
  assert.notEqual((await appDb.meta.get("auth")).refreshToken, old, "the rotated token replaces the old one");
});

test("auth: a refresh answered 401 signs out (phone kept), sync calls then fail as signed out; a 500 does not", async () => {
  routes["/v1/auth/login"] = () => [200, session({ accessToken: jwt(1) })];
  let status = 500;
  routes["/v1/auth/refresh"] = () => [status, { error: status === 401 ? "invalid_token" : "boom" }];
  const seen = [];
  const unsubscribe = subscribeAuth((current) => seen.push(current.state));
  await login({ phone: "0241234567", pin: "123456" });
  await assert.rejects(refresh(), (error) => error.status === 500);
  assert.equal(getAuthState().state, "signedIn");
  status = 401;
  await assert.rejects(refresh(), (error) => error.status === 401);
  unsubscribe();
  assert.equal(getAuthState().state, "signedOut");
  assert.equal(seen.indexOf("signedOut"), seen.length - 1, "signedOut only after the 401");
  assert.deepEqual(await appDb.meta.get("auth"), { key: "auth", phone: "0241234567" });
  await assert.rejects(syncTransport.send({ events: [], things: [] }), (error) => error.code === "signed_out");
});

test("auth: a stored sign-in survives a restart; the first request refreshes", async () => {
  routes["/v1/auth/login"] = () => [200, session()];
  routes["/v1/auth/refresh"] = () => [200, session()];
  routes["/v1/sync/pull"] = (_body, init) => [200, { events: [], things: [], cursor: 0, hasMore: false, auth: init.headers.authorization }];
  await login({ phone: "0241234567", pin: "123456" });
  resetAuthMemory();
  assert.equal((await loadAuth()).state, "signedIn");
  const reply = await syncTransport.fetchPage({ shopId: "s-1", since: 7, limit: 500 });
  assert.match(reply.auth, /^Bearer /);
  assert.deepEqual(calls.map((call) => call.path), ["/v1/auth/login", "/v1/auth/refresh", "/v1/sync/pull?shopId=s-1&since=7&limit=500"]);
});

test("auth: a 401 on a request refreshes once and tries again", async () => {
  routes["/v1/auth/login"] = () => [200, session()];
  routes["/v1/auth/refresh"] = () => [200, session()];
  let first = true;
  routes["/v1/sync/push"] = () => {
    if (first) {
      first = false;
      return [401, { error: "expired" }];
    }
    return [200, { acceptedIds: [], rejected: [], cursor: 1 }];
  };
  await login({ phone: "0241234567", pin: "123456" });
  assert.deepEqual(await authorizedRequest("/sync/push", { body: {} }), { acceptedIds: [], rejected: [], cursor: 1 });
  assert.equal(calls.filter((call) => call.path === "/v1/auth/refresh").length, 1);
});

test("auth: needsRecoveryCode is kept from owner replies and cleared by a new recovery code", async () => {
  routes["/v1/auth/login"] = () => [200, session({ needsRecoveryCode: true })];
  routes["/v1/auth/new-recovery-code"] = (body) => [200, { recoveryCode: `code-for-${body.pin}` }];
  await login({ phone: "0241234567", pin: "123456" });
  assert.equal(getAuthState().needsRecoveryCode, true);
  assert.equal((await newRecoveryCode({ pin: "123456" })).recoveryCode, "code-for-123456");
  assert.equal(getAuthState().needsRecoveryCode, false);
  assert.equal((await appDb.meta.get("auth")).needsRecoveryCode, false);
});

test("auth: devices list and revoke (200 with a body); logout ends the sign-in even when offline", async () => {
  const { deviceId } = await getDevice();
  routes["/v1/auth/login"] = () => [200, session()];
  routes["/v1/devices"] = () => [200, [{ id: "dev-2", name: "Till", users: [] }]];
  routes["/v1/devices/dev-2/revoke"] = () => [200, { endedSessionsFor: ["u-2"], deviceBlocked: true }];
  routes["/v1/auth/logout"] = () => {
    throw new TypeError("Failed to fetch");
  };
  await login({ phone: "0241234567", pin: "123456" });
  assert.equal((await listDevices())[0].id, "dev-2");
  assert.deepEqual(await revokeDevice("dev-2"), { endedSessionsFor: ["u-2"], deviceBlocked: true });
  await assert.rejects(logout(), TypeError);
  assert.equal(calls.at(-1).body.deviceId, deviceId);
  assert.equal(getAuthState().state, "signedOut");
});

test("auth: a reply without tokens is an error, not a sign-in", async () => {
  routes["/v1/auth/login"] = () => [200, { ok: true }];
  await assert.rejects(login({ phone: "0241234567", pin: "123456" }), ApiError);
  assert.equal(getAuthState().state, "signedOut");
});

test("dev console: installed only in a dev build", () => {
  const target = {};
  assert.equal(installDevConsole(target), false);
  assert.equal(target.storekeeperSync, undefined);
});
