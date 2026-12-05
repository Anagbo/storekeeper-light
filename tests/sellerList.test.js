import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch, syncTransport } from "../src/sync/auth.js";
import {
  SELLERS_KEY, isSharedPhone, loadSellerList, refreshSellerList, resetSellerListMemory, sellerListOf
} from "../src/sync/sellerList.js";

// Shared phone, item 2: the seller list is read from the device endpoint and kept per shop in the
// shop's own database; offline the kept list is used; a shop that is not shared keeps nothing.
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/${name}.json`, import.meta.url), "utf8"));
const contract = fixture("auth/device-sellers");
const SHOP = contract.response.shopId;
const SALESPERSON = Object.freeze({ state: "signedIn", role: "salesperson", userId: "c2", shopIds: [SHOP] });
let database;
let counter = 0;

beforeEach(async () => {
  counter += 1;
  database = createShopDatabase(SHOP, { name: `seller-list-${counter}` });
  await database.open();
  resetSellerListMemory();
});
afterEach(async () => {
  database.close();
  resetAuthMemory();
});

const reply = (changes = {}) => ({ ...structuredClone(contract.response), ...changes });

test("a shared phone keeps the sellers with salt, hash and pinVersion, and reads them back after a restart", async () => {
  const result = await refreshSellerList(SHOP, { fetchSellers: async () => reply(), database, auth: SALESPERSON });
  assert.equal(result.list.shared, true);
  const stored = await database.syncState.get(SELLERS_KEY);
  const [seller] = contract.response.sellers;
  assert.deepEqual(stored.sellers, [{ userId: seller.userId, name: seller.name, pinSet: true, salt: seller.salt, hash: seller.hash, pinVersion: 1, iterations: 20000 }]);
  resetSellerListMemory();
  assert.equal(isSharedPhone(SHOP), false, "nothing in memory after a restart");
  await loadSellerList(database);
  assert.equal(isSharedPhone(SHOP), true);
  assert.equal(sellerListOf(SHOP).sellers[0].name, seller.name);
});

test("offline or a failing read keeps what was kept", async () => {
  await refreshSellerList(SHOP, { fetchSellers: async () => reply(), database, auth: SALESPERSON });
  await assert.rejects(() => refreshSellerList(SHOP, { fetchSellers: async () => { throw new TypeError("Failed to fetch"); }, database, auth: SALESPERSON }));
  assert.equal((await database.syncState.get(SELLERS_KEY)).sellers.length, 1);
  assert.equal(isSharedPhone(SHOP), true);
});

test("a removed person is gone at the next read; switched off, nothing is kept", async () => {
  await refreshSellerList(SHOP, { fetchSellers: async () => reply(), database, auth: SALESPERSON });
  await refreshSellerList(SHOP, { fetchSellers: async () => reply({ sellers: [] }), database, auth: SALESPERSON });
  assert.deepEqual(sellerListOf(SHOP).sellers, []);
  await refreshSellerList(SHOP, { fetchSellers: async () => reply({ shared: false, sellers: [] }), database, auth: SALESPERSON });
  assert.equal(await database.syncState.get(SELLERS_KEY), undefined);
  assert.equal(isSharedPhone(SHOP), false);
});

test("a seller with no PIN yet is kept with pinSet false and no hash", async () => {
  const sellers = [{ userId: "c4", name: "Ama", pinSet: false, salt: null, hash: null, pinVersion: 0, iterations: 20000 }];
  await refreshSellerList(SHOP, { fetchSellers: async () => reply({ sellers }), database, auth: SALESPERSON });
  assert.deepEqual(sellerListOf(SHOP).sellers.map(({ pinSet, hash }) => ({ pinSet, hash })), [{ pinSet: false, hash: null }]);
});

test("an owner's session and a signed-out phone never ask", async () => {
  let asked = 0;
  const fetchSellers = async () => { asked += 1; return reply(); };
  assert.deepEqual(await refreshSellerList(SHOP, { fetchSellers, database, auth: { ...SALESPERSON, role: "owner" } }), { skipped: true });
  assert.deepEqual(await refreshSellerList(SHOP, { fetchSellers, database, auth: { state: "signedOut" } }), { skipped: true });
  assert.equal(asked, 0);
});

test("the transport asks the contract's path with the salesperson's bearer", async () => {
  const API = "http://localhost:8080";
  const calls = [];
  await appDb.meta.clear();
  setAuthFetch(async (url, init) => {
    calls.push({ path: url.slice(API.length), method: init.method, authorization: init.headers.authorization });
    const body = url.includes("/auth/login")
      ? { ...fixture("auth/login").response, accessExpiresAt: Date.now() + 900_000 }
      : contract.response;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  });
  await setApiUrl(API);
  await login({ phone: "024 412 3456", pin: "482913" });
  const answer = await syncTransport.fetchSellers(SHOP);
  assert.deepEqual(answer, contract.response);
  const last = calls.at(-1);
  assert.equal(last.method, "GET");
  assert.equal(last.path, contract.path.replace("{shopId}", SHOP));
  assert.match(last.authorization, /^Bearer /);
});
