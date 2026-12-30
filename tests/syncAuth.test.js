import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, test } from "node:test";
import { appDb, getDevice } from "../src/db/appDb.js";
import { readRememberedOwner } from "../src/db/rememberedOwner.js";
import { deleteShop } from "../src/db/shops.js";
import {
  ApiError, DEFAULT_DEVICE_NAME, addShop, addStaff, authErrorKind, authorizedRequest, changePin, getAccessToken, getApiUrl,
  getAuthState, listDevices, loadAuth, login, logout, newRecoveryCode, recoverOwnerPin, refresh, registerShop, resetAuthMemory,
  resetStaffPin, revokeDevice, setApiUrl, setAuthFetch, subscribeAuth, syncTransport
} from "../src/sync/auth.js";
import { installDevConsole } from "../src/sync/devConsole.js";

// The sign-in client against a stub that answers with the server's contract fixtures
// (tests/fixtures/contract/auth/, copied from the backend's AuthContractTest examples).

const URL = "http://localhost:8080";
// knownRoles (rules_global.view_only_owner, 30 Dec 2026): sent with a sign-in and a change of PIN; the backend's
// examples do not have it yet, and an older server ignores it.
const KNOWN_ROLES_PATHS = ["/v1/auth/login", "/v1/auth/change-pin", "/v1/auth/recover-owner-pin"];
function fixture(name) {
  const example = JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
  if (KNOWN_ROLES_PATHS.includes(example.path)) example.request.knownRoles = ["owner", "salesperson", "viewer"];
  return example;
}
let calls = [];
let routes = {};

// The fixture's Session with an access token that is still valid now (the fixture times are fixed).
function session(name, extra = {}) {
  return { ...fixture(name).response, accessExpiresAt: Date.now() + 15 * 60_000, ...extra };
}

// Field names and JSON types, nested; values left out.
function shape(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return ["array", ...new Set(value.map(shape).map((item) => JSON.stringify(item)))];
  if (typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])]));
  return Number.isInteger(value) ? "integer" : typeof value;
}

function reply(status, response) {
  return [status, response ?? undefined];
}

function answer(name, extra) {
  const { status, response } = fixture(name);
  return () => reply(status, response && extra ? { ...response, ...extra } : response);
}

function stubFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, body, authorization: init.headers.authorization });
    const route = routes[`${init.method} ${path.split("?")[0]}`];
    const [status, response] = route ? await route(body, init) : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (response === undefined ? "" : JSON.stringify(response)) };
  };
}

async function signIn(extra = {}) {
  routes["POST /v1/auth/login"] = () => reply(200, session("login", extra));
  await login({ phone: "024 412 3456", pin: "482913" });
  calls = [];
}

// The request the client made matches the fixture's: method, path, bearer or not, body field names and types.
function assertMatchesFixture(call, name, path) {
  const expected = fixture(name);
  assert.equal(call.method, expected.method, `${name}: method`);
  assert.equal(call.path, `/v1${path}`, `${name}: path`);
  assert.equal(Boolean(call.authorization), expected.bearer !== null, `${name}: bearer`);
  assert.deepEqual(shape(call.body ?? null), shape(expected.request), `${name}: request body`);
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
  const error = await login({ phone: "0244123456", pin: "123456" }).catch((caught) => caught);
  assert.equal(error.code, "no_server_address");
  assert.equal(authErrorKind(error), "noServer");
});

async function authWithBuildEnv(env) {
  const moduleUrl = new globalThis.URL(`../src/sync/auth.js?test-prod=${env.PROD}`, import.meta.url);
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (url !== moduleUrl.href) return nextLoad(url, context);
      return {
        format: "module",
        source: `import.meta.env = ${JSON.stringify(env)};\n${readFileSync(moduleUrl, "utf8")}`,
        shortCircuit: true
      };
    }
  });
  try {
    return await import(moduleUrl.href);
  } finally {
    hooks.deregister();
  }
}

test("auth: production allows HTTPS and local HTTP API addresses only", async () => {
  const auth = await authWithBuildEnv({ PROD: true, VITE_API_URL: "http://api.example.test" });
  await auth.setApiUrl("");
  assert.equal(await auth.getApiUrl(), "", "refuses the insecure build address");
  assert.equal(
    await auth.login({ phone: "0244123456", pin: "123456" }).catch((error) => auth.authErrorKind(error)),
    "noServer"
  );
  for (const address of [
    "https://api.example.test", "http://localhost:8080", "http://127.0.0.12",
    "http://[::1]:8080", "http://10.2.3.4", "http://172.16.0.1",
    "http://172.31.0.1", "http://192.168.10.1"
  ]) {
    await auth.setApiUrl(` ${address}/ `);
    assert.equal(await auth.getApiUrl(), address);
  }
  for (const address of [
    "http://api.example.test", "http://localhost.example.test", "http://127.example.test",
    "http://172.15.0.1", "http://172.32.0.1", "ftp://localhost", "invalid address"
  ]) {
    await auth.setApiUrl(address);
    assert.equal(await auth.getApiUrl(), "", address);
    assert.equal((await appDb.settings.get(auth.API_URL_SETTING_KEY)).value, address);
  }
});

test("auth: development still accepts public HTTP API addresses", async () => {
  const address = "http://api.example.test";
  const auth = await authWithBuildEnv({ PROD: false, VITE_API_URL: `${address}/` });
  await auth.setApiUrl("");
  assert.equal(await auth.getApiUrl(), address);
});

test("auth: register-shop sends exactly the contract body (name, country, international phone) and keeps the 201 Session", async () => {
  const { deviceId } = await getDevice();
  routes["POST /v1/auth/register-shop"] = () => reply(201, session("register-shop"));
  const result = await registerShop({ name: "Ama Mensah", userId: "5f0c2d7e-8a41-4b6e-9c3a-1e2f4d6b8a90", shopId: "0193a8c0-0000-7000-8000-0000000000a1", shopName: "Ama’s Provisions", phone: "024 412 3456", pin: "482913", country: "GH", deviceName: "Tecno Spark 10" });
  assertMatchesFixture(calls[0], "register-shop", "/auth/register-shop");
  assert.deepEqual(calls[0].body, { ...fixture("register-shop").request, shopName: "Ama’s Provisions", deviceId });
  assert.equal(result.recoveryCode, "7KQM-H4XP-2RTW");
  const stored = await appDb.meta.get("auth");
  assert.equal(stored.refreshToken, fixture("register-shop").response.refreshToken);
  assert.equal(stored.refreshExpiresAt, fixture("register-shop").response.refreshExpiresAt);
  assert.equal(stored.phone, "+233244123456");
  assert.equal("accessToken" in stored, false, "the access token is never stored");
  assert.deepEqual(getAuthState(), { state: "signedIn", userId: "5f0c2d7e-8a41-4b6e-9c3a-1e2f4d6b8a90", role: "owner", shopIds: ["0193a8c0-0000-7000-8000-0000000000a1"], needsRecoveryCode: false, phone: "+233244123456", name: "Ama Mensah", capabilities: fixture("register-shop").response.capabilities, limits: {}, planCapabilities: fixture("register-shop").response.planCapabilities, planId: "pilot" });
});

test("auth: a phone that is not a valid number for the country is refused here and never sent", async () => {
  for (const call of [
    () => login({ phone: "12345", pin: "482913" }),
    () => registerShop({ name: "Ama", shopId: "s", shopName: "Shop", phone: "0244123456", pin: "482913", country: "NG" }),
    () => changePin({ phone: "", pin: "305718", newPin: "860241" }),
    () => recoverOwnerPin({ phone: "+234803", recoveryCode: "x", newPin: "715284" })
  ]) {
    const error = await call().catch((caught) => caught);
    assert.equal(error.code, "invalid_phone");
    assert.equal(authErrorKind(error), "invalidField");
  }
  assert.equal(calls.length, 0);
});

test("first connect keeps exactly the six reconnect fields through logout and restart", async () => {
  const { request } = fixture("register-shop");
  routes["POST /v1/auth/register-shop"] = answer("register-shop");
  routes["POST /v1/auth/logout"] = answer("logout");
  await registerShop({ ...request, phone: "024 412 3456" });
  const expected = {
    shopId: request.shopId, shopName: request.shopName, country: request.country,
    ownerUserId: request.userId, ownerName: request.name, ownerPhone: request.phone
  };
  assert.deepEqual(await readRememberedOwner(request.shopId), expected);
  await logout();
  resetAuthMemory();
  assert.deepEqual(await readRememberedOwner(request.shopId), expected);
});

test("an owner sign-in remembers a legacy shop, a salesperson cannot replace the owner, and deleting the shop forgets it", async () => {
  const { shopId, shopName, country, userId } = fixture("register-shop").request;
  await appDb.shops.put({ id: shopId, name: shopName, country });
  assert.equal(await readRememberedOwner(shopId), null);
  await signIn({ name: "Updated owner" });
  const expected = { shopId, shopName, country, ownerUserId: userId, ownerName: "Updated owner", ownerPhone: "+233244123456" };
  assert.deepEqual(await readRememberedOwner(shopId), expected);
  await signIn({ role: "salesperson", userId: "seller", name: "Seller" });
  assert.deepEqual(await readRememberedOwner(shopId), expected);
  await deleteShop(shopId);
  assert.equal(await readRememberedOwner(shopId), null);
});

test("auth: login, change-pin and recover-owner-pin send the contract bodies; a device name is always sent", async () => {
  const { deviceId } = await getDevice();
  routes["POST /v1/auth/login"] = () => reply(200, session("login"));
  routes["POST /v1/auth/change-pin"] = () => reply(200, session("change-pin"));
  routes["POST /v1/auth/recover-owner-pin"] = () => reply(200, session("recover-owner-pin"));
  await login({ phone: "0244123456", pin: "482913", deviceName: "Tecno Spark 10" });
  assertMatchesFixture(calls[0], "login", "/auth/login");
  assert.deepEqual(calls[0].body, { ...fixture("login").request, deviceId });

  await changePin({ phone: "020 876 5432", pin: "305718", newPin: "860241" });
  assertMatchesFixture(calls[1], "change-pin", "/auth/change-pin");
  assert.deepEqual(calls[1].body, { ...fixture("change-pin").request, deviceId, deviceName: DEFAULT_DEVICE_NAME });
  assert.equal(getAuthState().role, "salesperson");
  assert.equal(getAuthState().needsRecoveryCode, false, "absent for a salesperson");

  const recovered = await recoverOwnerPin({ phone: "+233244123456", recoveryCode: "7KQM-H4XP-2RTW", newPin: "715284", deviceName: "Tecno Spark 10" });
  assertMatchesFixture(calls[2], "recover-owner-pin", "/auth/recover-owner-pin");
  assert.deepEqual(calls[2].body, { ...fixture("recover-owner-pin").request, deviceId });
  assert.equal(recovered.recoveryCode, "N9CF-6VBD-XS3M");
  assert.equal(getAuthState().role, "owner");
});

test("auth: the owner endpoints send the contract bodies, with the bearer, and return the contract replies", async () => {
  await signIn();
  routes["POST /v1/auth/new-recovery-code"] = answer("new-recovery-code");
  // The reply's access token covers the new shop and is used straight away (its end is in the future).
  const shopsExpiry = Date.now() + 900_000;
  routes["POST /v1/shops"] = answer("shops", { accessExpiresAt: shopsExpiry });
  routes["POST /v1/shops/s-1/staff"] = answer("staff-create");
  routes["POST /v1/shops/s-1/staff/u-2/reset-pin"] = answer("staff-reset-pin");
  routes["GET /v1/devices"] = answer("devices");
  routes["POST /v1/devices/dev-2/revoke"] = answer("device-revoke");

  assert.deepEqual(await newRecoveryCode({ pin: "482913" }), fixture("new-recovery-code").response);
  assertMatchesFixture(calls.at(-1), "new-recovery-code", "/auth/new-recovery-code");

  assert.deepEqual(await addShop({ shopId: "0193a8c0-0000-7000-8000-0000000000a2", shopName: "Ama’s Provisions Kejetia", country: "GH" }), { ...fixture("shops").response, accessExpiresAt: shopsExpiry });
  assertMatchesFixture(calls.at(-1), "shops", "/shops");
  assert.deepEqual(getAuthState().shopIds, fixture("shops").response.shopIds, "the session's shops follow the reply");

  assert.deepEqual(await addStaff("s-1", { name: "Kofi Boateng", phone: "0208765432", tempPin: "305718" }), fixture("staff-create").response);
  assertMatchesFixture(calls.at(-1), "staff-create", "/shops/s-1/staff");
  assert.equal(calls.at(-1).authorization, `Bearer ${fixture("shops").response.accessToken}`, "the new access token, with no refresh");
  assert.deepEqual(calls.at(-1).body, fixture("staff-create").request);

  assert.equal(await resetStaffPin("s-1", "u-2", { tempPin: "592046" }), undefined);
  assertMatchesFixture(calls.at(-1), "staff-reset-pin", "/shops/s-1/staff/u-2/reset-pin");

  const devices = await listDevices();
  assertMatchesFixture(calls.at(-1), "devices", "/devices");
  assert.deepEqual(shape(devices), shape(fixture("devices").response));
  assert.equal(devices[0].users[0].userName, "Ama Mensah");

  assert.deepEqual(await revokeDevice("dev-2"), { endedSessionsFor: ["8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41"], deviceBlocked: true });
  assertMatchesFixture(calls.at(-1), "device-revoke", "/devices/dev-2/revoke");
});

test("auth: every refresh sends the contract body (refresh token and device id); callers share one refresh", async () => {
  const { deviceId } = await getDevice();
  await signIn({ accessExpiresAt: Date.now() - 1 });
  routes["POST /v1/auth/refresh"] = () => reply(200, session("refresh"));
  const old = (await appDb.meta.get("auth")).refreshToken;
  await Promise.all([refresh(), refresh(), getAccessToken()]);
  const refreshes = calls.filter((call) => call.path === "/v1/auth/refresh");
  assert.equal(refreshes.length, 1);
  assertMatchesFixture(refreshes[0], "refresh", "/auth/refresh");
  assert.deepEqual(refreshes[0].body, { refreshToken: old, deviceId });
  assert.equal((await appDb.meta.get("auth")).refreshToken, fixture("refresh").response.refreshToken, "the rotated token replaces the old one");
});

// view-owner-2, item 1: the server refuses every change that carries a viewer's access token, so the calls that
// sign in, renew or end a session carry none: the refresh token or the PIN in the body is their proof. For everybody.
test("auth: login, change-pin, refresh, recover-owner-pin and logout send no Authorization header, also while a valid access token is held", async () => {
  for (const role of ["owner", "salesperson", "viewer"]) {
    const answerSession = (name) => () => reply(200, session(name, { role, userId: `u-${role}`, shopIds: [`s-${role}`] }));
    for (const name of ["login", "change-pin", "refresh", "recover-owner-pin"]) routes[`POST /v1/auth/${name}`] = answerSession(name);
    routes["POST /v1/auth/logout"] = answer("logout");
    routes["GET /v1/devices"] = answer("devices");
    const phone = "0244123456";
    const steps = {
      login: () => login({ phone, pin: "482913" }),
      "change-pin": () => changePin({ phone, pin: "305718", newPin: "860241" }),
      refresh: () => refresh(),
      "recover-owner-pin": () => recoverOwnerPin({ phone, recoveryCode: "7KQM-H4XP-2RTW", newPin: "715284" }),
      logout: () => logout()
    };
    await login({ phone, pin: "482913" });
    for (const [name, step] of Object.entries(steps)) {
      // The token is there and is sent with an ordinary request: the step before had one to send.
      await listDevices();
      assert.match(calls.at(-1).authorization, /^Bearer /, `${role}: a token is held before ${name}`);
      calls = [];
      await step();
      assert.deepEqual(calls.map((call) => call.path), [`/v1/auth/${name}`], `${role}: ${name}`);
      assert.equal(calls[0].authorization, undefined, `${role}: no Authorization header on ${name}`);
    }
  }
});

test("auth: the access token's end comes from accessExpiresAt", async () => {
  await signIn({ accessExpiresAt: Date.now() + 10 * 60_000 });
  routes["POST /v1/auth/refresh"] = () => reply(200, session("refresh"));
  assert.equal(await getAccessToken(), fixture("login").response.accessToken);
  assert.equal(calls.length, 0, "still valid: no refresh");
});

test("auth: a reused refresh token (401 invalid_refresh) signs out, phone kept; sync then fails as signed out; a 500 does not", async () => {
  await signIn();
  let failure = [500, undefined];
  routes["POST /v1/auth/refresh"] = () => failure;
  const seen = [];
  const unsubscribe = subscribeAuth((current) => seen.push(current.state));
  await assert.rejects(refresh(), (error) => error.status === 500 && authErrorKind(error) === "serverError");
  assert.equal(getAuthState().state, "signedIn");
  const reused = fixture("errors/refresh_reused");
  failure = [reused.status, reused.response];
  const error = await refresh().catch((caught) => caught);
  unsubscribe();
  assert.equal(error.code, "invalid_refresh");
  assert.equal(authErrorKind(error), "signedOut");
  assertMatchesFixture(calls.at(-1), "errors/refresh_reused", "/auth/refresh");
  assert.equal(getAuthState().state, "signedOut");
  assert.equal(seen.indexOf("signedOut"), seen.length - 1, "signedOut only after the 401");
  // The contract's session replies carry the account's name (4 Dec 2026); it is kept with the phone.
  assert.deepEqual(await appDb.meta.get("auth"), { key: "auth", phone: "+233244123456", name: fixture("login").response.name });
  await assert.rejects(syncTransport.send({ events: [], things: [] }), (caught) => caught.code === "signed_out");
});

test("auth: any refresh 401, with or without a body, signs out", async () => {
  await signIn();
  routes["POST /v1/auth/refresh"] = () => reply(401, undefined);
  await assert.rejects(refresh(), (error) => error.status === 401 && error.code === "");
  assert.equal(getAuthState().state, "signedOut");
});

test("auth: sign-in errors from the contract are read as their codes; a locked user is the same as a wrong PIN", async () => {
  const expected = {
    "errors/invalid_credentials": "wrongPhoneOrPin",
    "errors/locked": "wrongPhoneOrPin",
    "errors/too_many_attempts": "tooManyAttempts",
    "errors/device_revoked": "deviceRevoked"
  };
  for (const [name, kind] of Object.entries(expected)) {
    const { status, response, request } = fixture(name);
    routes["POST /v1/auth/login"] = () => reply(status, response);
    calls = [];
    const error = await login({ phone: request.phone, pin: request.pin, deviceName: request.deviceName }).catch((caught) => caught);
    assertMatchesFixture(calls[0], name, "/auth/login");
    assert.ok(error instanceof ApiError, name);
    assert.equal(error.status, status, name);
    assert.equal(error.code, response.error, name);
    assert.equal(authErrorKind(error), kind, name);
    assert.equal(getAuthState().state, "signedOut", name);
  }
  routes["POST /v1/auth/login"] = () => reply(403, { error: "pin_change_required" });
  assert.equal(authErrorKind(await login({ phone: "0208765432", pin: "305718" }).catch((caught) => caught)), "pinChangeRequired");
  routes["POST /v1/auth/register-shop"] = () => reply(409, { error: "registration_failed" });
  assert.equal(authErrorKind(await registerShop({ name: "Ama", shopId: "s", shopName: "Shop", phone: "0244123456", pin: "482913", country: "GH" }).catch((caught) => caught)), "alreadyExists");
  const taken = fixture("errors/user_id_taken");
  routes["POST /v1/auth/register-shop"] = answer("errors/user_id_taken");
  calls = [];
  const { userId, shopId, shopName, name, phone, pin, country, deviceName } = taken.request;
  assert.equal(authErrorKind(await registerShop({ userId, shopId, shopName, name, phone, pin, country, deviceName }).catch((caught) => caught)), "alreadyExists");
  assertMatchesFixture(calls[0], "errors/user_id_taken", "/auth/register-shop");
  routes["POST /v1/auth/register-shop"] = () => reply(400, { error: "invalid_userId" });
  assert.equal(authErrorKind(await registerShop({ userId: "not-a-uuid", shopId, shopName, name, phone, pin, country }).catch((caught) => caught)), "invalidField");
  routes["POST /v1/auth/register-shop"] = () => reply(400, { error: "invalid_name" });
  assert.equal(authErrorKind(await registerShop({ name: "", shopId: "s", shopName: "Shop", phone: "0244123456", pin: "482913", country: "GH" }).catch((caught) => caught)), "invalidField");
});

test("auth: a bearer 401 (unauthorized, or no body) refreshes once and tries again", async () => {
  for (const name of ["errors/unauthorized", "errors/not_signed_in"]) {
    await signIn();
    routes["POST /v1/auth/refresh"] = () => reply(200, session("refresh"));
    const { status, response } = fixture(name);
    let first = true;
    routes["GET /v1/devices"] = () => {
      if (!first) return reply(200, fixture("devices").response);
      first = false;
      return reply(status, response);
    };
    assert.equal((await listDevices())[0].id, fixture("devices").response[0].id, name);
    assert.deepEqual(calls.map((call) => call.path), ["/v1/devices", "/v1/auth/refresh", "/v1/devices"], name);
    assert.equal(getAuthState().state, "signedIn", name);
  }
});

test("auth: forbidden and owner_only (403, with or without a body) are forbidden and keep the sign-in", async () => {
  await signIn();
  for (const [name, call] of [["errors/forbidden", listDevices], ["errors/owner_only", syncTransport.send]]) {
    const { method, path, request } = fixture(name);
    routes[`${method} ${path}`] = answer(name);
    const error = await call(request).catch((caught) => caught);
    assert.equal(error.status, 403, name);
    assert.equal(authErrorKind(error), "forbidden", name);
    assert.equal(getAuthState().state, "signedIn", name);
  }
  assert.equal(calls.filter((call) => call.path === "/v1/auth/refresh").length, 0);
});

test("auth: a push for a shop the server does not know is shop_not_registered", async () => {
  await signIn();
  const { status, response, request } = fixture("errors/shop_not_registered");
  routes["POST /v1/sync/push"] = () => reply(status, response);
  const error = await syncTransport.send(request).catch((caught) => caught);
  assert.equal(error.status, 404);
  assert.equal(error.code, "shop_not_registered");
  assert.equal(authErrorKind(error), "shopNotRegistered");
});

test("auth: a stored sign-in survives a restart; the first request refreshes", async () => {
  await signIn();
  routes["POST /v1/auth/refresh"] = () => reply(200, session("refresh"));
  routes["GET /v1/sync/pull"] = (_body, init) => [200, { events: [], things: [], cursor: 0, hasMore: false, auth: init.headers.authorization }];
  resetAuthMemory();
  assert.equal((await loadAuth()).state, "signedIn");
  const page = await syncTransport.fetchPage({ shopId: "s-1", since: 7, limit: 500 });
  assert.equal(page.auth, `Bearer ${fixture("refresh").response.accessToken}`);
  assert.deepEqual(calls.map((call) => call.path), ["/v1/auth/refresh", "/v1/sync/pull?shopId=s-1&since=7&limit=500"]);
});

test("auth: needsRecoveryCode is kept from owner replies and cleared by a new recovery code", async () => {
  await signIn({ needsRecoveryCode: true });
  routes["POST /v1/auth/new-recovery-code"] = answer("new-recovery-code");
  assert.equal(getAuthState().needsRecoveryCode, true);
  assert.equal((await newRecoveryCode({ pin: "482913" })).recoveryCode, "B8WQ-3MZK-T5HN");
  assert.equal(getAuthState().needsRecoveryCode, false);
  assert.equal((await appDb.meta.get("auth")).needsRecoveryCode, false);
});

// The architect, 30 Dec 2026: the owner who may only look has a recovery code of his own.
test("auth: needsRecoveryCode is kept from a viewer's reply, never from a salesperson's", async () => {
  await signIn({ role: "viewer", needsRecoveryCode: true });
  assert.equal(getAuthState().needsRecoveryCode, true);
  await signIn({ role: "salesperson", needsRecoveryCode: true });
  assert.equal(getAuthState().needsRecoveryCode, false);
});

test("auth: logout sends the contract body (204, no reply) and ends the sign-in, even when offline", async () => {
  const { deviceId } = await getDevice();
  await signIn();
  routes["POST /v1/auth/logout"] = answer("logout");
  // sweep_30b point 26: the palette remembered for the next start goes with the sign-in.
  const removed = [];
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {}, removeItem: (key) => removed.push(key) } });
  try {
    await logout();
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  }
  assert.deepEqual(removed, ["shop.palette"]);
  assertMatchesFixture(calls[0], "logout", "/auth/logout");
  assert.deepEqual(calls[0].body, { refreshToken: fixture("login").response.refreshToken, deviceId, unlinkDevice: false });
  assert.equal(getAuthState().state, "signedOut");

  await signIn();
  routes["POST /v1/auth/logout"] = () => {
    throw new TypeError("Failed to fetch");
  };
  const error = await logout().catch((caught) => caught);
  assert.ok(error instanceof TypeError);
  assert.equal(authErrorKind(error), "offline");
  assert.equal(getAuthState().state, "signedOut");
});

test("auth: explicit logout unlink sends the logout-unlink contract", async () => {
  await signIn();
  routes["POST /v1/auth/logout"] = answer("logout-unlink");
  await logout({ unlinkDevice: true });
  assertMatchesFixture(calls[0], "logout-unlink", "/auth/logout");
  assert.equal(calls[0].body.unlinkDevice, fixture("logout-unlink").request.unlinkDevice);
});

// A1: the kept session is read inside the write's transaction, so a refresh reply that arrives after a
// sign-out (an older copy of the session) never writes the tokens back.
test("auth: a sign-out during a refresh is not overwritten by the refresh's older copy", async () => {
  await signIn();
  let answerRefresh;
  let refreshSent;
  const sent = new Promise((resolve) => { refreshSent = resolve; });
  routes["POST /v1/auth/refresh"] = () => {
    refreshSent();
    return new Promise((resolve) => { answerRefresh = () => resolve(reply(200, session("refresh"))); });
  };
  routes["POST /v1/auth/logout"] = answer("logout");
  const refreshing = refresh().catch((caught) => caught);
  await sent;
  await logout();
  answerRefresh();
  const error = await refreshing;
  assert.equal(error.code, "signed_out");
  assert.equal(getAuthState().state, "signedOut");
  assert.deepEqual(await appDb.meta.get("auth"), { key: "auth", phone: "+233244123456", name: fixture("login").response.name });
  await assert.rejects(getAccessToken(), (caught) => caught.code === "signed_out");
});

test("auth: a reply that is not a contract Session is an error, not a sign-in", async () => {
  const good = session("login");
  const { accessExpiresAt: _gone, ...noExpiry } = good;
  for (const bad of [{ ok: true }, { ...good, accessToken: "" }, noExpiry, { ...good, role: "admin" }, { access_token: "a", refresh_token: "r" }]) {
    routes["POST /v1/auth/login"] = () => reply(200, bad);
    await assert.rejects(login({ phone: "0244123456", pin: "482913" }), (error) => error instanceof ApiError && error.code === "no_tokens");
    assert.equal(getAuthState().state, "signedOut");
  }
});

test("dev console: installed only in a dev build", () => {
  const target = {};
  assert.equal(installDevConsole(target), false);
  assert.equal(target.storekeeperSync, undefined);
});
