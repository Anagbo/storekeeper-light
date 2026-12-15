import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import {
  RECEIPT_COUNTER_KEY, RECEIPT_IDENTITY_KEY, formatReceiptNo, isReceiptNo, keepReceiptIdentity, loadReceiptIdentity, receiptPrefix, takeReceiptNo
} from "../src/db/receiptNumber.js";
import { recordCashSale } from "../src/db/sales.js";
import { addShop, login, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { eventToWire, eventFromWire } from "../src/sync/wire.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";

// rules_global.receipt_identity: “Receipt no. {code}-{letter}-{number}”. The code and the letter come
// from the server's session reply (shops[].shopCode, shops[].phoneLetter); the number is this phone's,
// taken in the sale's own transaction, saved on the sale and synced as receipt_no.

const SHOP_ID = TEST_SHOP.shopId;
const fixture = (path) => JSON.parse(readFileSync(new URL(`./fixtures/contract/${path}`, import.meta.url), "utf8"));

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await useTestShop();
  await Promise.all([db.transactions, db.payments, db.debts, db.customers, db.products, db.stockEvents, db.settings].map((table) => table.clear()));
  await db.meta.delete(RECEIPT_COUNTER_KEY);
  await appDb.meta.delete(RECEIPT_IDENTITY_KEY);
});

const identify = (phoneLetter, shopCode = "K7M2") => keepReceiptIdentity([{ id: SHOP_ID, name: "Test Shop", role: "owner", phoneLetter, shopCode }]);
const cashSale = (amountPesewas = 500) => recordCashSale({ amountPesewas });

test("the number: four digits with leading zeros, growing past 9999; only the server's characters, never over 24", () => {
  assert.equal(formatReceiptNo("K7M2-A", 42), "K7M2-A-0042");
  assert.equal(formatReceiptNo("K7M2-A", 9999), "K7M2-A-9999");
  assert.equal(formatReceiptNo("K7M2-A", 10000), "K7M2-A-10000");
  const longest = formatReceiptNo("K7M2-ZZ", 99999);
  assert.equal(longest, "K7M2-ZZ-99999");
  assert.equal(longest.length, 13, "4 + 1 + 2 + 1 + 5");
  assert.equal(formatReceiptNo("K7M2-ZZ", Number.MAX_SAFE_INTEGER).length, 24, "the largest safe number is exactly 24");
  assert.equal(formatReceiptNo("K7M2-ZZZZZZ", Number.MAX_SAFE_INTEGER), null, "never more than 24 characters");
  for (const bad of [0, -1, 1.5, NaN]) assert.equal(formatReceiptNo("K7M2-A", bad), null);
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  for (const letter of [...letters, ...letters.flatMap((first) => letters.map((second) => first + second))]) {
    for (const number of [1, 42, 9999, 10000, 99999]) {
      const receiptNo = formatReceiptNo(receiptPrefix({ shopCode: "K7M2", phoneLetter: letter }), number);
      assert.match(receiptNo, /^[A-Za-z0-9-]{1,24}$/, receiptNo);
    }
  }
  assert.equal(isReceiptNo("K7M2-A 0042"), false);
  assert.equal(isReceiptNo(""), false);
});

test("the prefix needs both a valid shop code and a valid letter", () => {
  assert.equal(receiptPrefix({ shopCode: "K7M2", phoneLetter: "AB" }), "K7M2-AB");
  assert.equal(receiptPrefix({ shopCode: "K7M2" }), null, "no letter yet");
  assert.equal(receiptPrefix({ phoneLetter: "A" }), null, "no shop code yet");
  for (const shopCode of ["K7M0", "K7O2", "K1M2", "K7I2", "k7m2", "K7M", "K7M22"]) assert.equal(receiptPrefix({ shopCode, phoneLetter: "A" }), null, shopCode);
  for (const phoneLetter of ["a", "ABC", "1", ""]) assert.equal(receiptPrefix({ shopCode: "K7M2", phoneLetter }), null, phoneLetter);
});

test("every session reply fixture carries shopCode and phoneLetter, and both are kept per shop", async () => {
  for (const name of ["register-shop", "login", "change-pin", "recover-owner-pin", "refresh", "shops"]) {
    const reply = fixture(`auth/${name}.json`).response;
    for (const shop of reply.shops) assert.ok(receiptPrefix(shop), `${name}: ${JSON.stringify(shop)}`);
  }
  const reply = fixture("auth/shops.json").response;
  await keepReceiptIdentity(reply.shops);
  assert.deepEqual(await loadReceiptIdentity(reply.shops[1].id), { phoneLetter: reply.shops[1].phoneLetter, shopCode: "P3XH" });
  // A reply without them (an older server) keeps what was kept.
  await keepReceiptIdentity([{ id: reply.shops[1].id, name: "x", role: "owner" }]);
  assert.equal((await loadReceiptIdentity(reply.shops[1].id)).shopCode, "P3XH");
});

test("sign-in, refresh and Add a shop keep each shop's phoneLetter and shopCode from the reply; a sign-out keeps them", async () => {
  const URL = "http://localhost:8080";
  const routes = {};
  resetAuthMemory();
  setAuthFetch(async (url, init) => {
    const route = routes[`${init.method} ${url.slice(URL.length).split("?")[0]}`];
    const [status, response] = route ? route() : [404, { error: "not_found" }];
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(response) };
  });
  await setApiUrl(`${URL}/`);
  const session = (name) => ({ ...fixture(`auth/${name}.json`).response, accessExpiresAt: Date.now() + 900_000 });
  try {
    routes["POST /v1/auth/login"] = () => [200, session("login")];
    await login({ phone: "024 412 3456", pin: "482913" });
    const shopA = session("login").shops[0];
    assert.deepEqual(await loadReceiptIdentity(shopA.id), { phoneLetter: shopA.phoneLetter, shopCode: "K7M2" });
    routes["POST /v1/auth/refresh"] = () => [200, session("refresh")];
    await refresh();
    assert.deepEqual(await loadReceiptIdentity(shopA.id), { phoneLetter: "AB", shopCode: "K7M2" }, "read again from every reply");
    const second = fixture("auth/shops.json").response.shops[1];
    routes["POST /v1/shops"] = () => [201, { shopId: second.id, accessToken: "a-2", accessExpiresAt: Date.now() + 900_000, shopIds: [shopA.id, second.id], shops: fixture("auth/shops.json").response.shops }];
    await addShop({ shopId: second.id, shopName: second.name, country: "GH" });
    assert.equal((await loadReceiptIdentity(second.id)).shopCode, "P3XH");
    await appDb.meta.delete("auth");
    assert.equal((await loadReceiptIdentity(second.id)).shopCode, "P3XH", "kept per shop, not with the session");
  } finally {
    resetAuthMemory();
  }
});

test("a phone with no letter or no shop code yet saves the sale with no receipt_no", async () => {
  const sale = await cashSale();
  assert.equal("receipt_no" in sale, false);
  await keepReceiptIdentity([{ id: SHOP_ID, phoneLetter: "A" }]);
  assert.equal("receipt_no" in await cashSale(), false, "a letter alone is not enough");
  assert.equal(await db.meta.get(RECEIPT_COUNTER_KEY), undefined, "the counter does not move");
});

test("cash and credit sales take the next number of this phone, saved on the record", async () => {
  await identify("A");
  const first = await cashSale();
  const second = await recordCreditSale({ name: "Ama", amountPesewas: 1200 });
  const third = await cashSale();
  assert.equal(first.receipt_no, "K7M2-A-0001");
  assert.equal(second.saleTransaction.receipt_no, "K7M2-A-0002");
  assert.equal(third.receipt_no, "K7M2-A-0003");
  assert.equal((await db.transactions.get(second.transactionId)).receipt_no, "K7M2-A-0002", "kept with the sale");
});

test("the same save attempt again keeps its number and takes no new one", async () => {
  await identify("A");
  const first = await recordCashSale({ amountPesewas: 500, attemptId: "try-1" });
  const again = await recordCashSale({ amountPesewas: 500, attemptId: "try-1" });
  assert.equal(again.receipt_no, first.receipt_no);
  assert.equal((await cashSale()).receipt_no, "K7M2-A-0002");
});

test("two phones of one shop (different letters) never print the same number", async () => {
  await identify("A");
  const onA = await cashSale();
  await identify("B");
  const onB = await cashSale();
  assert.equal(onA.receipt_no, "K7M2-A-0001");
  assert.equal(onB.receipt_no, "K7M2-B-0001");
  assert.notEqual(onA.receipt_no, onB.receipt_no);
});

test("a failed save leaves no record with its number; saved sales never share a number", async () => {
  await identify("A");
  await cashSale();
  await assert.rejects(db.transaction("rw", db.meta, db.transactions, async () => {
    await takeReceiptNo(db);
    throw new Error("save failed");
  }));
  const next = await cashSale();
  const numbers = (await db.transactions.toArray()).map((sale) => sale.receipt_no);
  assert.equal(numbers.length, 2);
  assert.equal(new Set(numbers).size, 2, "no number on two sales");
  assert.equal(next.receipt_no, "K7M2-A-0002");
});

test("restore from a backup continues after the highest number restored for this phone", async () => {
  await identify("A");
  for (let index = 0; index < 3; index += 1) await cashSale();
  const backup = await buildBackup();
  backup.data.transactions = backup.data.transactions.map((sale, index) => ({ ...sale, receipt_no: `K7M2-A-${String(40 + index).padStart(4, "0")}` }));
  // A new phone of the same shop: nothing on it and no counter.
  await db.transactions.clear();
  await db.meta.delete(RECEIPT_COUNTER_KEY);
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  assert.equal((await cashSale()).receipt_no, "K7M2-A-0043");
  // A restore with lower numbers never moves the counter back.
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  assert.equal((await cashSale()).receipt_no, "K7M2-A-0044");
});

test("sync: receipt_no goes out in the transaction payload (contract events/transaction.json) and comes back as sent", async () => {
  await identify("A");
  const sale = await cashSale();
  const stored = await db.transactions.get(sale.id);
  const [wire] = [eventToWire("transactions", stored)];
  assert.equal(wire.payload.receipt_no, "K7M2-A-0001");
  assert.equal(eventFromWire(wire).record.receipt_no, "K7M2-A-0001");
  const contract = fixture("events/transaction.json");
  assert.ok(isReceiptNo(contract.payload.receipt_no));
  assert.equal(eventFromWire(contract).record.receipt_no, contract.payload.receipt_no);
});
