import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { addShop, loadSessionShops, login, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";

// rules_global.combined_money part 8: the session keeps the server's shop list ({ id, name }), so My money
// (33, All shops) names a shop that is not on this phone. src/db/rememberedOwner.js keeps names only for
// shops already on this phone, so it does not cover this.

const URL = "http://localhost:8080";
const fixture = (name) => JSON.parse(readFileSync(new globalThis.URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const A = "0193a8c0-0000-7000-8000-0000000000a1";
const B = "0193a8c0-0000-7000-8000-0000000000b2";
const C = "0193a8c0-0000-7000-8000-0000000000c3";
let routes = {};

const session = (name, extra = {}) => ({ ...fixture(name).response, accessExpiresAt: Date.now() + 15 * 60_000, ...extra });

beforeEach(async () => {
  resetAuthMemory();
  await appDb.meta.clear();
  await appDb.settings.clear();
  routes = {};
  setAuthFetch(async (url, init) => {
    const route = routes[`${init.method} ${url.slice(URL.length).split("?")[0]}`];
    const [status, response] = route ? route() : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => (response === undefined ? "" : JSON.stringify(response)) };
  });
  await setApiUrl(`${URL}/`);
});
afterEach(() => resetAuthMemory());

test("sign-in keeps the server's shop names with the session; a refresh without names keeps them; Add a shop adds its name", async () => {
  routes["POST /v1/auth/login"] = () => [200, session("login", { shopIds: [A, B], shops: [{ id: A, name: "Accra Main", role: "owner" }, { id: B, name: " Takoradi ", role: "owner" }] })];
  await login({ phone: "024 412 3456", pin: "482913" });
  assert.deepEqual(await loadSessionShops(), [{ id: A, name: "Accra Main" }, { id: B, name: "Takoradi" }]);

  routes["POST /v1/auth/refresh"] = () => [200, session("refresh", { shopIds: [A, B], shops: [] })];
  await refresh();
  assert.deepEqual(await loadSessionShops(), [{ id: A, name: "Accra Main" }, { id: B, name: "Takoradi" }], "a reply without names keeps the kept ones");

  routes["POST /v1/shops"] = () => [201, { shopId: C, accessToken: "a-2", accessExpiresAt: Date.now() + 900_000, shopIds: [A, B, C], shops: [{ id: C, name: "Tema" }] }];
  await addShop({ shopId: C, shopName: "Tema", country: "GH" });
  assert.deepEqual(await loadSessionShops(), [{ id: A, name: "Accra Main" }, { id: B, name: "Takoradi" }, { id: C, name: "Tema" }]);
  assert.equal("accessToken" in (await appDb.meta.get("auth")), false, "still no access token stored");
});

test("another person's sign-in never keeps the names of the one before; signed out lists nothing", async () => {
  routes["POST /v1/auth/login"] = () => [200, session("login", { shopIds: [A, B], shops: [{ id: A, name: "Accra Main" }, { id: B, name: "Takoradi" }] })];
  await login({ phone: "024 412 3456", pin: "482913" });
  routes["POST /v1/auth/login"] = () => [200, session("login", { userId: "0193a8c0-0000-7000-8000-00000000ffff", shopIds: [B], shops: [] })];
  await login({ phone: "024 412 3456", pin: "482913" });
  assert.deepEqual(await loadSessionShops(), [{ id: B, name: "" }]);
  await appDb.meta.put({ key: "auth", phone: "+233244123456", name: "Ama" });
  assert.deepEqual(await loadSessionShops(), []);
});
