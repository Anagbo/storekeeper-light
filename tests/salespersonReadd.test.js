import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { aliasesOf } from "../src/db/accountAliases.js";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { addEvent } from "../src/db/envelope.js";
import { loadShopAccounts, shopAccount } from "../src/db/shopAccounts.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { recordsOfPerson, withSellerNames } from "../src/pos/transactionFeed.js";
import { holdShop, outboxHeld } from "../src/sync/accessLost.js";
import { getAuthState, login, logout, PHONE_USED_BY_OTHER, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { stopShopSync } from "../src/sync/engine.js";
import { pushOnce } from "../src/sync/push.js";

// A salesperson re-added after a server reset (owner decision, 12 Dec 2026): the server gives them a new
// user id; this phone still holds the old one. The same number signing in again as a salesperson adopts
// the held sales (src/sync/readdedAccount.js); anyone else is refused as before (A6).

const fixture = JSON.parse(readFileSync(new URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));
const OLD = "0193a8c0-0000-7000-8000-0000000000c2";
const NEW = "0193a8c0-0000-7000-8000-0000000000c7";
const OTHER_SELLER = "0193a8c0-0000-7000-8000-0000000000c6";
const SHOP = "0193a8c0-0000-7000-8000-0000000000a1";
const PHONE = "0241234567";
const PHONE_INTL = "+233241234567";
const PIN = "482913";
let replyUser;
let replyRole;
let calls;

function session() {
  return {
    ...fixture.response, userId: replyUser, role: replyRole, name: "Kofi", shopIds: [SHOP], shops: [{ id: SHOP, name: "Market", role: replyRole }],
    accessToken: `access-${replyUser}`, refreshToken: `refresh-${replyUser}`, accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000
  };
}

beforeEach(async () => {
  stopShopSync();
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  resetAuthMemory();
  calls = [];
  setAuthFetch(async (url, init) => {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ pathname, body });
    const [status, reply] = pathname === "/v1/auth/login" ? [200, session()] : pathname === "/v1/auth/logout" ? [204, undefined] : [404, { error: "not_found" }];
    return { ok: status < 400, status, text: async () => (reply === undefined ? "" : JSON.stringify(reply)) };
  });
  await setApiUrl("https://fake.test");
  // Kofi signs in as a salesperson on his phone, the shop is joined, one sale reaches the server.
  replyUser = OLD;
  replyRole = "salesperson";
  await login({ phone: PHONE, pin: PIN, country: "GH" });
  await createShop("Market", { id: SHOP });
  await openShop(SHOP);
  await addEvent(db.transactions, { id: "sent-sale", type: "sale", amountPesewas: 800, total_amount: 800, soldBy: OLD });
  await db.outbox.clear();
  // The server is reset: the session ends; three sales wait (one by another seller of the shared phone)
  // and one was refused earlier.
  await logout();
  for (const [id, soldBy] of [["held-1", OLD], ["held-2", OLD], ["held-other", OTHER_SELLER], ["refused", OLD]]) {
    await addEvent(db.transactions, { id, type: "sale", amountPesewas: 500, total_amount: 500, soldBy });
  }
  const refusedRow = await db.outbox.where("recordId").equals("refused").first();
  await db.outbox.delete(refusedRow.opId);
  await db.syncRejected.add({ recordId: "refused", table: "transactions", reason: "invalid_actor", at: Date.now() });
  calls = [];
});

afterEach(async () => {
  stopShopSync();
  await closeShop();
  resetAuthMemory();
});

const sale = (id) => db.transactions.get(id);
const unlinked = () => calls.some(({ pathname, body }) => pathname === "/v1/auth/logout" && body?.unlinkDevice === true);

async function signInAgain(user = NEW, phone = PHONE) {
  replyUser = user;
  return login({ phone, pin: PIN, country: "GH" });
}

test("the account keeps the number it signed in with, and never a PIN or a token", async () => {
  assert.equal(shopAccount(SHOP).phone, PHONE_INTL);
  const stored = JSON.stringify(await appDb.meta.get("shopAccounts"));
  assert.doesNotMatch(stored, new RegExp(`${PIN}|access-|refresh-`));
});

test("the same number re-added as a salesperson signs in and adopts the held sales", async () => {
  await signInAgain();
  assert.equal(getAuthState().state, "signedIn");
  assert.equal(getAuthState().userId, NEW);
  assert.equal(shopAccount(SHOP).userId, NEW);
  assert.equal(unlinked(), false);
  for (const id of ["held-1", "held-2"]) assert.deepEqual({ actorId: (await sale(id)).actorId, soldBy: (await sale(id)).soldBy }, { actorId: NEW, soldBy: NEW });
  // Another seller of the shared phone keeps their soldBy; the account that saved it is the new id.
  assert.deepEqual({ actorId: (await sale("held-other")).actorId, soldBy: (await sale("held-other")).soldBy }, { actorId: NEW, soldBy: OTHER_SELLER });
  // A refused record is rewritten too, and stays refused until Try again.
  assert.equal((await sale("refused")).actorId, NEW);
  assert.equal(await db.syncRejected.where("recordId").equals("refused").count(), 1);
  assert.equal(await db.outbox.where("recordId").equals("refused").count(), 0);
  assert.deepEqual(await aliasesOf(SHOP, NEW), [OLD]);

  const sent = [];
  const pushed = await pushOnce(SHOP, {
    actorId: NEW, database: db,
    send: async (body) => {
      sent.push(...body.events);
      return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] };
    }
  });
  assert.equal(pushed.rejected, 0);
  const byId = Object.fromEntries(sent.map((event) => [event.id, event]));
  assert.deepEqual(Object.keys(byId).sort(), ["held-1", "held-2", "held-other"]);
  assert.equal(sent.length, 3, "each held sale is sent once");
  assert.deepEqual([byId["held-1"].actorId, byId["held-1"].soldBy], [NEW, NEW]);
  assert.deepEqual([byId["held-other"].actorId, byId["held-other"].soldBy], [NEW, OTHER_SELLER]);
});

test("a record the server already has keeps the old id", async () => {
  await signInAgain();
  assert.deepEqual({ actorId: (await sale("sent-sale")).actorId, soldBy: (await sale("sent-sale")).soldBy }, { actorId: OLD, soldBy: OLD });
  assert.equal(await db.outbox.where("recordId").equals("sent-sale").count(), 0);
});

test("a different number is refused exactly as before", async () => {
  const before = await db.transactions.toArray();
  await assert.rejects(signInAgain(NEW, "0207654321"), (error) => error.code === PHONE_USED_BY_OTHER);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(unlinked(), true);
  assert.equal(getAuthState().state, "signedOut");
  assert.equal(shopAccount(SHOP).userId, OLD);
  assert.deepEqual(await db.transactions.toArray(), before);
  assert.deepEqual(await aliasesOf(SHOP, NEW), []);
});

test("an owner signing in with the salesperson's number is refused", async () => {
  replyRole = "owner";
  await assert.rejects(signInAgain(), (error) => error.code === PHONE_USED_BY_OTHER);
  assert.equal(shopAccount(SHOP).userId, OLD);
  assert.equal((await sale("held-1")).actorId, OLD);
});

test("an account kept before numbers were kept is refused as before; nothing is guessed", async () => {
  const kept = await appDb.meta.get("shopAccounts");
  const { phone, ...withoutPhone } = kept.shops[SHOP];
  assert.equal(phone, PHONE_INTL);
  await appDb.meta.put({ ...kept, shops: { [SHOP]: withoutPhone } });
  await loadShopAccounts();
  // The number of the last sign-in on this phone is still kept device-wide: it is not used.
  assert.equal((await appDb.meta.get("auth")).phone, PHONE_INTL);
  await assert.rejects(signInAgain(), (error) => error.code === PHONE_USED_BY_OTHER);
  assert.equal(shopAccount(SHOP).userId, OLD);
  assert.equal((await sale("held-1")).actorId, OLD);
});

test("stopped while rewriting: nothing is half done, and the next sign-in finishes it", async () => {
  const fail = () => { throw new Error("storage full"); };
  db.transactions.hook("updating", fail);
  try {
    await assert.rejects(signInAgain());
  } finally {
    db.transactions.hook("updating").unsubscribe(fail);
  }
  assert.equal(getAuthState().state, "signedOut");
  assert.equal(shopAccount(SHOP).userId, OLD);
  assert.equal((await sale("held-1")).actorId, OLD);
  assert.equal(unlinked(), false);
  await signInAgain();
  assert.equal(shopAccount(SHOP).userId, NEW);
  assert.deepEqual([(await sale("held-1")).actorId, (await sale("held-1")).soldBy], [NEW, NEW]);
  assert.deepEqual(await aliasesOf(SHOP, NEW), [OLD]);
});

test("stopped after the rewrite, before the account switch: the next sign-in switches it", async () => {
  const fail = (modifications, key) => { if (key === "auth") throw new Error("storage full"); };
  appDb.meta.hook("updating", fail);
  try {
    await assert.rejects(signInAgain());
  } finally {
    appDb.meta.hook("updating").unsubscribe(fail);
  }
  assert.equal(shopAccount(SHOP).userId, OLD);
  assert.equal((await sale("held-1")).actorId, NEW, "the rewrite was kept");
  await signInAgain();
  assert.equal(getAuthState().userId, NEW);
  assert.equal(shopAccount(SHOP).userId, NEW);
  assert.deepEqual(await aliasesOf(SHOP, NEW), [OLD]);
});

test("the old id counts as the same person: Mine, the seller name and a held shop", async () => {
  await signInAgain();
  const records = await db.transactions.toArray();
  const aliases = await aliasesOf(SHOP, NEW);
  assert.ok(recordsOfPerson(records, NEW, false, aliases).some((record) => record.id === "sent-sale"));
  assert.ok(recordsOfPerson(records, NEW, true, aliases).some((record) => record.id === "sent-sale"));
  assert.equal(recordsOfPerson(records, NEW, false).some((record) => record.id === "sent-sale"), false);
  const [row] = withSellerNames([{ soldBy: OLD }], [{ userId: NEW, name: "Kofi" }], { userId: NEW, previous: aliases });
  assert.equal(row.soldByName, "Kofi");
  await holdShop(SHOP, { userId: OLD, reason: "removed_from_shop" });
  assert.equal(await outboxHeld(SHOP), false);
});

test("a second reset keeps every earlier id", async () => {
  await signInAgain();
  await logout();
  await signInAgain("0193a8c0-0000-7000-8000-0000000000c9");
  assert.deepEqual(await aliasesOf(SHOP, "0193a8c0-0000-7000-8000-0000000000c9"), [OLD, NEW]);
});
