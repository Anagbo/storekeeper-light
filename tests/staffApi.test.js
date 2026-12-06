import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb, getDevice } from "../src/db/appDb.js";
import { formatDate, formatTime } from "../src/lib/formatDate.js";
import { ApiError, addStaff, listStaff, login, removeStaff, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { addStaffFailure, lastSeenText, latestDevice, loadStaffAndPhones, removeStaffFailure, staffLoadFailure } from "../src/pos/staff.js";

// Staff and devices (82 to 84): the three staff calls against a stub answering with the server's contract
// fixtures (tests/fixtures/contract/auth/), what their failures mean on screen, and the last-seen words.

const URL = "http://localhost:8080";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
let calls = [];
let routes = {};

function stubFetch() {
  return async (url, init) => {
    const path = url.slice(URL.length);
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: init.headers.authorization });
    const route = routes[`${init.method} ${path}`];
    if (route === "offline") throw new TypeError("Failed to fetch");
    const [status, response] = route ? route() : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (response == null ? "" : JSON.stringify(response)) };
  };
}
const answer = (name) => () => [fixture(name).status, fixture(name).response];

beforeEach(async () => {
  resetAuthMemory();
  await appDb.meta.clear();
  await appDb.settings.clear();
  calls = [];
  routes = {};
  setAuthFetch(stubFetch());
  await setApiUrl(URL);
  routes["POST /v1/auth/login"] = () => [200, { ...fixture("login").response, accessExpiresAt: Date.now() + 15 * 60_000 }];
  await login({ phone: "024 412 3456", pin: "482913" });
  calls = [];
});
afterEach(() => resetAuthMemory());

test("staff: list is GET /v1/shops/{shopId}/staff with the owner's bearer", async () => {
  routes["GET /v1/shops/s-1/staff"] = answer("staff-list");
  assert.deepEqual(await listStaff("s-1"), fixture("staff-list").response);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].path, "/v1/shops/s-1/staff");
  assert.match(calls[0].authorization, /^Bearer /);
  assert.equal(calls[0].body, undefined);
});

test("staff: add is POST /v1/shops/{shopId}/staff with the international phone; phone_in_use is refused", async () => {
  routes["POST /v1/shops/s-1/staff"] = answer("staff-create");
  assert.deepEqual(await addStaff("s-1", { name: "Kofi Boateng", phone: "208765432", tempPin: "305718" }), fixture("staff-create").response);
  assert.deepEqual(calls[0].body, fixture("staff-create").request);
  assert.match(calls[0].authorization, /^Bearer /);
  routes["POST /v1/shops/s-1/staff"] = () => [409, { error: "phone_in_use" }];
  const error = await addStaff("s-1", { name: "Kofi", phone: "0208765432", tempPin: "305718" }).catch((caught) => caught);
  assert.equal(addStaffFailure(error), "phoneInUse");
});

test("staff: remove is POST /v1/shops/{shopId}/staff/{userId}/remove, no body, 204", async () => {
  routes["POST /v1/shops/s-1/staff/u-2/remove"] = answer("staff-remove");
  assert.equal(await removeStaff("s-1", "u-2"), undefined);
  assert.deepEqual(calls.map(({ method, path, body }) => ({ method, path, body })), [{ method: "POST", path: "/v1/shops/s-1/staff/u-2/remove", body: undefined }]);
  assert.match(calls[0].authorization, /^Bearer /);
});

test("staff: failures in plain words (offline, sign in, phone in use, anything else)", async () => {
  const offline = new TypeError("Failed to fetch");
  assert.equal(staffLoadFailure(offline), "offline");
  assert.equal(staffLoadFailure(new ApiError(401, "signed_out")), "signIn");
  assert.equal(staffLoadFailure(new ApiError(0, "no_server_address")), "signIn");
  assert.equal(staffLoadFailure(new ApiError(403, "forbidden")), "failed");
  assert.equal(staffLoadFailure(new ApiError(500, "")), "failed");
  assert.equal(addStaffFailure(offline), "offline");
  assert.equal(addStaffFailure(new ApiError(409, "phone_in_use")), "phoneInUse");
  assert.equal(addStaffFailure(new ApiError(400, "invalid_tempPin")), "failed");
  assert.equal(addStaffFailure(new ApiError(403, "owner_only")), "failed");
  assert.equal(removeStaffFailure(offline), "offline");
  assert.equal(removeStaffFailure(new ApiError(404, "not_found")), "failed");
  // A request that never got an answer reaches the screens as offline.
  routes["GET /v1/shops/s-1/staff"] = "offline";
  assert.equal(staffLoadFailure(await listStaff("s-1").catch((caught) => caught)), "offline");
});

test("staff: last seen today, yesterday or the date (dd/mm/yyyy)", () => {
  const now = new Date(2026, 11, 4, 18, 0).getTime();
  const today = new Date(2026, 11, 4, 17, 20).getTime();
  const yesterday = new Date(2026, 11, 3, 18, 5).getTime();
  const older = new Date(2026, 10, 28, 9, 0).getTime();
  assert.equal(lastSeenText(today, now), `Last seen today, ${formatTime(today)}`);
  assert.equal(lastSeenText(yesterday, now), `Last seen yesterday, ${formatTime(yesterday)}`);
  assert.equal(lastSeenText(older, now), `Last seen ${formatDate(older)}`);
  assert.match(formatDate(older), /^28\/11\/2026$/);
  assert.equal(lastSeenText(null, now), "Not seen yet");
});

test("staff: the open shop's salespersons and phones; this phone first, other shops' phones left out, a blocked phone kept", async () => {
  const { deviceId } = await getDevice();
  routes["GET /v1/shops/s-1/staff"] = () => [200, [
    { userId: "owner-1", name: "Ama", phone: "+233244123456", role: "owner", devices: [] },
    { userId: "u-2", name: "Kofi", phone: "+233208765432", role: "salesperson", devices: [{ id: "d-2", name: "Samsung A14", lastSeenAt: 2, revokedAt: null }, { id: "d-3", name: "Old", lastSeenAt: 9, revokedAt: 10 }] }
  ]];
  routes["GET /v1/devices"] = () => [200, [
    { id: "d-other", name: "Elsewhere", lastSeenAt: 50, revokedAt: null, users: [{ userId: "u-9", userName: "Yaw", role: "salesperson" }] },
    { id: "d-2", name: "Samsung A14", lastSeenAt: 2, revokedAt: null, users: [{ userId: "u-2", userName: "Kofi", role: "salesperson" }] },
    { id: "d-3", name: "Old", lastSeenAt: 9, revokedAt: 10, users: [{ userId: "u-2", userName: "Kofi", role: "salesperson" }] },
    { id: deviceId, name: "Tecno", lastSeenAt: 1, revokedAt: null, users: [{ userId: "owner-1", userName: "Ama", role: "owner" }] }
  ]];
  const { people, phones } = await loadStaffAndPhones("s-1", "owner-1");
  assert.deepEqual(people.map((person) => person.userId), ["u-2"]);
  // A phone that is only blocked stays listed (it says "Blocked"); the server leaves out a removed one.
  assert.deepEqual(phones.map((phone) => [phone.id, phone.thisOne, phone.blocked]), [[deviceId, true, false], ["d-2", false, false], ["d-3", false, true]]);
  assert.deepEqual(phones[0].users, [{ userId: "owner-1", name: "Ama", owner: true }]);
  assert.equal(latestDevice(people[0]).id, "d-2");
  assert.equal(latestDevice({ devices: [] }), null);
});
