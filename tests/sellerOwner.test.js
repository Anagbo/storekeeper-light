import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { ApiError, login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { addPhoneSeller, getPhoneSellers, removePhoneSeller, setPhoneShared, setSellerPin } from "../src/sync/sharedPhone.js";
import { loadPhone, phoneChangeFailure, phoneLoadFailure, phonePlanNotice } from "../src/pos/staffPhone.js";

// Shared phone, the owner's calls (89, 88 owner sets) against a stub answering with the server's contract
// fixtures (tests/fixtures/contract/auth/): paths, bodies, what failures mean, and that a PIN is not kept.

const URL = "http://localhost:8080";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const read = fixture("shared-phone");
const { shopId, deviceId } = read.response;
const userId = read.response.sellers[0].userId;
const pathOf = (contract) => contract.path.replace("{shopId}", shopId).replace("{deviceId}", deviceId).replace("{userId}", userId);
let calls = [];
let routes = {};

beforeEach(async () => {
  resetAuthMemory();
  await appDb.meta.clear();
  await appDb.settings.clear();
  routes = {};
  setAuthFetch(async (url, init) => {
    const path = url.slice(URL.length);
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: init.headers.authorization });
    const route = routes[`${init.method} ${path}`];
    if (route === "offline") throw new TypeError("Failed to fetch");
    const [status, response] = route ? route() : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (response == null ? "" : JSON.stringify(response)) };
  });
  await setApiUrl(URL);
  routes["POST /v1/auth/login"] = () => [200, { ...fixture("login").response, accessExpiresAt: Date.now() + 15 * 60_000 }];
  await login({ phone: "024 412 3456", pin: "482913" });
  calls = [];
});
afterEach(() => resetAuthMemory());

function answers(contract) {
  routes[`${contract.method} ${pathOf(contract)}`] = () => [contract.status, contract.response];
}

test("shared phone: the five owner calls use the contract's method, path and body", async () => {
  const cases = [
    ["shared-phone", () => getPhoneSellers(shopId, deviceId)],
    ["shared-phone-set", () => setPhoneShared(shopId, deviceId, true)],
    ["seller-add", () => addPhoneSeller(shopId, deviceId, userId)],
    ["seller-remove", () => removePhoneSeller(shopId, deviceId, userId)],
    ["seller-pin-set", () => setSellerPin(shopId, deviceId, userId, fixture("seller-pin-set").request.pin)]
  ];
  for (const [name, call] of cases) {
    const contract = fixture(name);
    answers(contract);
    calls = [];
    const result = await call();
    assert.equal(calls.length, 1, name);
    assert.equal(calls[0].method, contract.method, name);
    assert.equal(calls[0].path, pathOf(contract), name);
    assert.match(calls[0].authorization, /^Bearer /);
    if (contract.request === null) assert.equal(calls[0].body, undefined, name);
    else assert.deepEqual(calls[0].body, name === "seller-add" ? { userId } : contract.request, name);
    if (contract.response === null) assert.equal(result, undefined, name);
    else assert.deepEqual(result, contract.response, name);
  }
});

test("shared phone: the seller PIN is sent once and kept nowhere on this phone", async () => {
  answers(fixture("seller-pin-set"));
  await setSellerPin(shopId, deviceId, userId, "9317");
  assert.equal(calls.filter((call) => JSON.stringify(call.body ?? "").includes("9317")).length, 1);
  const kept = JSON.stringify([await appDb.meta.toArray(), await appDb.settings.toArray()]);
  assert.equal(kept.includes("9317"), false);
});

test("shared phone: the phone is read with the salespersons not yet on its list", async () => {
  answers(read);
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, [
    { userId, name: "Kofi", role: "salesperson" },
    { userId: "u-9", name: "Esi", role: "salesperson" },
    { userId: "owner-1", name: "Ama", role: "owner" }
  ]];
  const loaded = await loadPhone(shopId, deviceId, "owner-1");
  assert.equal(loaded.shared, true);
  assert.deepEqual(loaded.sellers, read.response.sellers);
  assert.deepEqual(loaded.others.map((person) => person.userId), ["u-9"]);
});

test("shared phone: what a failure means on screen", async () => {
  const caught = async (route) => {
    routes[`GET ${pathOf(read)}`] = route;
    return getPhoneSellers(shopId, deviceId).catch((error) => error);
  };
  const notFound = await caught(() => [404, { error: "not_found" }]);
  assert.equal(phoneLoadFailure(notFound), "noSalesperson");
  assert.equal(phoneChangeFailure(notFound), "failed");
  const offline = await caught("offline");
  assert.equal(phoneLoadFailure(offline), "offline");
  assert.equal(phoneChangeFailure(offline), "offline");
  for (const name of ["errors/not_in_plan", "errors/limit_reached"]) {
    const contract = fixture(name);
    const error = await caught(() => [contract.status, contract.response]);
    assert.ok(error instanceof ApiError);
    assert.equal(phoneChangeFailure(error), "plan", name);
  }
  assert.deepEqual(phonePlanNotice(new ApiError(403, "not_in_plan")), { title: null, line: "Your plan does not include this." });
  assert.equal(phonePlanNotice(new ApiError(403, "limit_reached")).title, "You have reached your plan’s limit.");
});
