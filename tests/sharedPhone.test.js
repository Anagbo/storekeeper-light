import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, currentShopDatabase } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { authFailure } from "../src/pos/authFailure.js";
import { posText as t } from "../src/pos/i18n.js";
import {
  changePin, getAuthState, loadAuth, login, logout, recoverOwnerPin, registerShop, resetAuthMemory, setApiUrl, setAuthFetch
} from "../src/sync/auth.js";

// Pilot rule: a phone belongs to one person per shop.
const AMA = "5f0c2d7e-8a41-4b6e-9c3a-1e2f4d6b8a90";
const KOFI = "8c3e9b1a-4d2f-47a6-b5e0-92c17f3d6e41";
const PHONE = "0244123456";
let shopId;
let calls;

function replyAs(userId, shopIds = [shopId], role = "owner") {
  setAuthFetch(async (url, init) => {
    calls.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: `r-${userId}`, refreshExpiresAt: Date.now() + 9_000_000, userId, role, shopIds })
    };
  });
}

async function signIn(userId, shopIds, role) {
  replyAs(userId, shopIds, role);
  return login({ phone: PHONE, pin: "482913" });
}

const localOwner = async () => (await getMeta()).localOwnerActorId;

async function restart() {
  await closeShop();
  resetAuthMemory();
  await startShops();
}

// Everything stored on the phone, for "nothing deleted, nothing changed".
async function snapshot() {
  const database = currentShopDatabase();
  const dump = {};
  for (const table of [...appDb.tables, ...database.tables]) dump[`${table.db.name}.${table.name}`] = await table.toArray();
  return dump;
}

async function refused(attempt) {
  const before = await snapshot();
  const stateBefore = getAuthState();
  const error = await attempt().then(() => null, (caught) => caught);
  assert.deepEqual(authFailure(error), { kind: "phoneUsedByOther" });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(getAuthState(), stateBefore);
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  calls = [];
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
});
afterEach(() => resetAuthMemory());

test("shared phone: the same user signs in again, also after sign-out and restart", async () => {
  const owner = await localOwner();
  await signIn(owner);
  await logout();
  await signIn(owner);
  await logout();
  await restart();
  await signIn(owner);
  assert.equal(getAuthState().userId, owner);
});

test("shared phone: another user is refused, nothing is deleted or changed, and their session is ended", async () => {
  await signIn(await localOwner());
  await recordCashSale({ amountPesewas: 1200 });
  await refused(() => signIn(KOFI, [shopId], "salesperson"));
  assert.deepEqual(calls.filter(({ path }) => path === "/v1/auth/logout").map(({ body }) => body.refreshToken), [`r-${KOFI}`]);
  await logout();
  await refused(() => signIn(KOFI));
  await restart();
  await loadAuth();
  await refused(() => signIn(KOFI));
});

test("shared phone: a shop nobody signed in to counts as opened by its local owner", async () => {
  await recordCashSale({ amountPesewas: 1200 });
  await refused(() => signIn(KOFI));
  await signIn(await localOwner());
});

test("shared phone: PIN recovery and PIN change by another user are refused too", async () => {
  await signIn(await localOwner());
  replyAs(KOFI);
  await refused(() => recoverOwnerPin({ phone: PHONE, recoveryCode: "x", newPin: "905172" }));
  await refused(() => changePin({ phone: PHONE, pin: "111111", newPin: "905172" }));
});

test("shared phone: the owner signs up with the phone's own id, then signs in again", async () => {
  const owner = await localOwner();
  replyAs(owner);
  await registerShop({ name: "Ama", userId: owner, shopId, shopName: "Shop", phone: PHONE, pin: "482913" });
  await logout();
  await signIn(owner);
  await logout();
  await refused(() => signIn(KOFI));
});

test("shared phone: a phone without the shop takes any user; another shop on it does not matter", async () => {
  await signIn(KOFI, ["shop-elsewhere"], "salesperson");
  assert.equal(getAuthState().userId, KOFI);
});

test("shared phone: a shop left half copied belongs to the user who started the copy", async () => {
  await signIn(KOFI, ["shop-elsewhere"]);
  const half = createShopDatabase("shop-elsewhere");
  await half.open();
  half.close();
  await logout();
  await refused(() => signIn(AMA, ["shop-elsewhere"]));
  await signIn(KOFI, ["shop-elsewhere"]);
});

test("shared phone: the message", () => {
  assert.equal(t("auth.phoneUsedByOther"), "This phone is already used by another person in this shop. Use your own phone.");
});
