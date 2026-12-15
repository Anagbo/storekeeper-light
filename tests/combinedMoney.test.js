import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase, shopDatabaseName } from "../src/db/db.js";
import { closeShop, createShop, listShops, openShop, parkShop } from "../src/db/shops.js";
import { readShopMoney } from "../src/db/shopMoneyReader.js";
import { combineShopMoney, loadCombinedMoney, loadCombinedShops, NOT_IN_TOTAL, SUMMED_FIELDS } from "../src/pos/combinedMoney.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { product, sale, saleLine } from "./helpers/builders.js";

// rules_global.combined_money parts 2, 4 and 7 (33, All shops): the read-only reader of each shop and the
// sum. The sum equals the sum of the shops' own My money figures for the same period object.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday; this week is Mon 16 Nov to Sun 22 Nov
const PERIOD = buildMyMoneyPeriod("week", NOW);
const at = (text) => new Date(text).getTime();

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}
beforeEach(freshDevice);

async function fill(shopId, tables) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    for (const [table, rows] of Object.entries(tables)) await database.table(table).bulkPut(rows);
  } finally {
    database.close();
  }
}

// Everything a reader could write to: each database's meta, sync state and outbox, and the list rows.
async function snapshot(ids) {
  const shops = {};
  for (const id of ids) {
    if (!(await Dexie.exists(shopDatabaseName(id)))) continue;
    const database = createShopDatabase(id);
    await database.open();
    shops[id] = {
      meta: await database.meta.toArray(),
      syncState: await database.syncState.toArray(),
      outbox: await database.outbox.toArray(),
      transactions: await database.transactions.count()
    };
    database.close();
  }
  return { list: await appDb.shops.toArray(), shops };
}

const line = (item, fields) => saleLine({ productId: item.id, name: item.name, ...fields }, { saved: true });

// Shop A (open, GH): Rice with a cost, Beans with none (never zero), one typed sale, a transport cost.
// Shop B (GH): a cost added later (Soap: the line has no cost of its own, the item has one now), an
// expense reversed by a reversal dated outside the week, a MoMo sale, a credit sale.
// Shop C: Nigeria. Shop D: parked. Shop E: in the list, its database gone. Shop F: only on the server.
async function fourShops() {
  const a = await createShop("Accra Main");
  const b = await createShop("Kumasi");
  const c = await createShop("Lagos", { country: "NG" });
  const d = await createShop("Old local");
  const e = await createShop("Gone");
  await parkShop(d.id);
  await Dexie.delete(shopDatabaseName(e.id));
  const rice = product({ name: "Rice", cost_price_pesewas: 400 });
  const beans = product({ name: "Beans" });
  await fill(a.id, {
    products: [rice, beans],
    transactions: [
      sale({ id: "a1", createdAt: at("2026-11-17T09:00:00"), amountPesewas: 1000, items_json: JSON.stringify([line(rice, { unitPricePesewas: 500, quantity: 2, cost: 400 })]) }),
      sale({ id: "a2", createdAt: at("2026-11-17T10:00:00"), amountPesewas: 700, items_json: JSON.stringify([line(beans, { unitPricePesewas: 700, cost: null })]) }),
      sale({ id: "a3", createdAt: at("2026-11-18T10:00:00"), amountPesewas: 300 }),
      { id: "a4", type: "expense", category: "transport", amountPesewas: 200, paidAmountPesewas: 200, payment_method: "cash", createdAt: at("2026-11-18T11:00:00") },
      sale({ id: "a-old", createdAt: at("2026-11-10T10:00:00"), amountPesewas: 99999 })
    ],
    syncState: [{ key: "sync", cursor: 4, lastPullAt: at("2026-11-18T14:00:00"), lastPushAt: null, status: "idle", lastError: "" }]
  });
  const soap = product({ name: "Soap", cost_price_pesewas: 150 });
  await fill(b.id, {
    products: [soap],
    transactions: [
      sale({ id: "b1", createdAt: at("2026-11-16T09:00:00"), amountPesewas: 600, payment_method: "momo", paymentType: "momo", items_json: JSON.stringify([line(soap, { unitPricePesewas: 200, quantity: 3 })]) }),
      sale({ id: "b2", createdAt: at("2026-11-19T09:00:00"), amountPesewas: 1000, paymentType: "credit", cashReceivedPesewas: 400 }),
      { id: "b3", type: "expense", category: "stock", amountPesewas: 500, paidAmountPesewas: 500, payment_method: "cash", createdAt: at("2026-11-17T12:00:00") },
      { id: "b4", type: "income_reversal", reversalOfTransactionId: "b3", amountPesewas: 500, createdAt: at("2026-11-25T12:00:00") }
    ],
    syncState: [{ key: "sync", cursor: 9, lastPullAt: at("2026-11-18T08:00:00"), pullPending: true, status: "idle", lastError: "" }]
  });
  await fill(c.id, { transactions: [sale({ id: "c1", createdAt: at("2026-11-17T09:00:00"), amountPesewas: 5000 })] });
  await fill(d.id, { transactions: [sale({ id: "d1", createdAt: at("2026-11-17T09:00:00"), amountPesewas: 7000 })] });
  await openShop(a.id);
  return { a, b, c, d, e, f: { id: "0190aaaa-0000-7000-8000-000000000001", name: "Takoradi" } };
}

async function loadAll(shops) {
  const rows = await listShops();
  return loadCombinedMoney({
    period: PERIOD,
    shops: rows.map((row) => ({ id: row.id, name: row.name, parked: row.parked === true })),
    openId: shops.a.id,
    listedIds: rows.map((row) => row.id),
    sessionShops: [{ id: shops.a.id, name: "Accra Main" }, shops.f]
  });
}

// Each shop's own My money, for the same period object (read after the sum, since loadMyMoneyReport may
// make a meta record).
async function ownReport(shopId) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    return await loadMyMoneyReport({ period: PERIOD, now: NOW, database });
  } finally {
    database.close();
  }
}

test("All shops: every figure is the sum of the included shops' own My money figures, item-cost profit with N and M too", async () => {
  const shops = await fourShops();
  const ids = Object.values(shops).map((shop) => shop.id);
  const before = await snapshot(ids);
  const combined = await loadAll(shops);
  assert.deepEqual(await snapshot(ids), before, "nothing written to any shop database or the list (unsentSales, meta, sync state, outbox)");

  const own = [await ownReport(shops.a.id), await ownReport(shops.b.id)];
  for (const field of SUMMED_FIELDS) {
    assert.equal(combined.summary[field], own[0].summary[field] + own[1].summary[field], field);
    assert.ok(Number.isSafeInteger(combined.summary[field]), `${field} is integer pesewas`);
  }
  // rules_global.blended_profit (15 Dec 2026): the sum of each shop's own Estimated profit (A: Sc 10.00 of
  // S 20.00, exactly one half, blended; B: Sc 6.00 of 16.00, cash-based).
  assert.deepEqual([own[0].estimatedProfit.method, own[1].estimatedProfit.method], ["blended", "cash"]);
  assert.equal(combined.estimatedProfit, own[0].estimatedProfit.amount + own[1].estimatedProfit.amount, "Estimated profit = the sum of each shop's own figure");
  assert.deepEqual(combined.estimated, { amount: combined.estimatedProfit, method: "blended" });
  assert.deepEqual(combined.itemProfit, {
    profitPesewas: own[0].itemProfit.profitPesewas + own[1].itemProfit.profitPesewas,
    countedLines: own[0].itemProfit.countedLines + own[1].itemProfit.countedLines,
    totalLines: own[0].itemProfit.totalLines + own[1].itemProfit.totalLines
  });
  // A: Rice 2 x (5.00 - 4.00) counted; Beans (no cost) and the typed sale not counted. B: Soap 3 x (2.00 - 1.50)
  // with the item's current cost (added later); the credit sale typed, not counted.
  assert.deepEqual(combined.itemProfit, { profitPesewas: 200 + 150, countedLines: 2, totalLines: 5 }, "an unknown cost is never zero");
  assert.equal(combined.summary.stockBought, 0, "the reversed expense is not counted, its reversal dated after the week");
  assert.equal(combined.summary.moneyIn, 1000 + 700 + 300 + 600 + 400);
  assert.equal(combined.summary.moneyLeft, combined.summary.moneyIn - combined.summary.moneySpent);
  assert.equal(combined.includedCount, 2);
});

test("All shops: another currency, a parked shop and a shop with no database here are not in the total, each with its reason", async () => {
  const shops = await fourShops();
  const combined = await loadAll(shops);
  const reason = Object.fromEntries(combined.rows.map((row) => [row.name, row.reason]));
  assert.deepEqual(reason, {
    "Accra Main": null,
    Kumasi: null,
    Lagos: NOT_IN_TOTAL.currency,
    "Old local": NOT_IN_TOTAL.parked,
    Gone: NOT_IN_TOTAL.notOnPhone,
    Takoradi: NOT_IN_TOTAL.notOnPhone
  });
  for (const row of combined.rows.filter((entry) => entry.reason)) assert.equal(row.moneyLeft, null, `${row.name}: no amount`);
  assert.equal(combined.summary.sales, 1000 + 700 + 300 + 600 + 1000, "Lagos and the parked shop add nothing");
  assert.equal(await Dexie.exists(shopDatabaseName(shops.e.id)), false, "the reader never makes an empty database");
  assert.equal(await Dexie.exists(shopDatabaseName(shops.f.id)), false);
  const open = combined.rows.find((row) => row.open);
  assert.equal(open.name, "Accra Main");
  assert.deepEqual(open.sync, { lastPullAt: at("2026-11-18T14:00:00"), pullPending: false });
  assert.deepEqual(combined.rows.find((row) => row.name === "Kumasi").sync, { lastPullAt: at("2026-11-18T08:00:00"), pullPending: true });
});

test("All shops: the item-cost card is left out when no line is counted in any shop (never 0.00)", () => {
  const read = (transactions) => ({ found: true, currency: "GHS", transactions, products: [], sync: { lastPullAt: null, pullPending: false } });
  const combined = combineShopMoney([
    { id: "x", name: "X", open: true, read: read([sale({ id: "x1", amountPesewas: 500, items_json: JSON.stringify([saleLine({ cost: null }, { saved: true })]) })]) },
    { id: "y", name: "Y", read: read([sale({ id: "y1", amountPesewas: 800 })]) }
  ], { openCurrency: "GHS" });
  assert.equal(combined.itemProfit, null);
  assert.equal(combined.estimatedProfit, 1300);
  assert.deepEqual(combined.estimated, { amount: 1300, method: "cash" }, "every shop cash-based: the sum line stays");
});

test("All shops, blended profit: two shops with different margins give the sum of their own figures, never an average margin; another currency stays out", () => {
  const read = (transactions, products, currency = "GHS") => ({ found: true, currency, transactions, products, sync: { lastPullAt: null, pullPending: false } });
  const cheap = product({ name: "Cheap", cost_price_pesewas: 900 });
  const dear = product({ name: "Dear", cost_price_pesewas: 500 });
  const combined = combineShopMoney([
    // X: S 100.00 all counted at a 10% margin: 10.00.
    { id: "x", name: "X", open: true, read: read([sale({ id: "x1", amountPesewas: 10000, items_json: JSON.stringify([line(cheap, { unitPricePesewas: 1000, quantity: 10 })]) })], [cheap]) },
    // Y: S 100.00, Sc 50.00 at a 50% margin: 25.00 × 100 / 50 = 50.00.
    { id: "y", name: "Y", read: read([
      sale({ id: "y1", amountPesewas: 5000, items_json: JSON.stringify([line(dear, { unitPricePesewas: 1000, quantity: 5 })]) }),
      sale({ id: "y2", amountPesewas: 5000 })
    ], [dear]) },
    // Z: another currency, a big figure that must not count.
    { id: "z", name: "Z", read: read([sale({ id: "z1", amountPesewas: 900000 })], [], "NGN") }
  ], { openCurrency: "GHS" });
  assert.deepEqual(combined.rows.map((row) => row.figures?.estimated.amount ?? null), [1000, 5000, null]);
  assert.equal(combined.estimatedProfit, 1000 + 5000);
  // One margin across the shops (35.00 / 150.00 × 200.00 = 46.67) is never used.
  assert.notEqual(combined.estimatedProfit, 4667);
  assert.deepEqual(combined.estimated, { amount: 6000, method: "blended" });
});

test("who sees All shops: an owner with 2 or more shops here and manage_shops; one shop or a salesperson gets nothing", async () => {
  const a = await createShop("Accra Main");
  const owner = { userId: "owner-1", role: "owner" };
  const signedIn = { state: "signedIn", userId: "owner-1", role: "owner", shopIds: [a.id, "server-only"] };
  const kept = [{ id: a.id, name: "Accra Main" }, { id: "server-only", name: "Takoradi" }];
  const ask = (fields) => loadCombinedShops({ currentId: a.id, accountOf: () => owner, auth: signedIn, mayManage: () => true, readSessionShops: async () => kept, ...fields });
  assert.equal((await ask()).combine, false, "one shop: nothing new");
  const b = await createShop("Kumasi");
  const both = await ask();
  assert.equal(both.combine, true);
  assert.deepEqual(both.shops.map((shop) => shop.id), [a.id, b.id]);
  assert.deepEqual(both.sessionShops, kept, "the server's names come with the signed-in owner's session");
  assert.deepEqual((await ask({ auth: { ...signedIn, userId: "owner-2" } })).sessionShops, [], "another person's session lists nothing here");
  assert.equal((await ask({ mayManage: () => false })).combine, false, "no manage_shops");
  assert.equal((await ask({ accountOf: () => ({ userId: "seller-1", role: "salesperson" }), auth: { state: "signedOut" } })).combine, false, "a salesperson");
  assert.deepEqual((await ask({ auth: { state: "signedOut" } })).sessionShops, [], "signed out: shops on this phone only");
});

test("the reader of a shop that is not open needs its list row and its database; it closes what it opened", async () => {
  const shop = await createShop("Kumasi");
  const range = { start: PERIOD.start, end: PERIOD.end };
  const opened = [];
  const create = (id) => { const database = createShopDatabase(id); opened.push(database); return database; };
  const read = await readShopMoney(shop.id, range, { create });
  assert.equal(read.found, true);
  assert.equal(read.currency, "GHS");
  assert.equal(opened[0].isOpen(), false, "closed after the read");
  assert.deepEqual(await readShopMoney("0190aaaa-0000-7000-8000-00000000000f", range, { create }), { found: false, shopId: "0190aaaa-0000-7000-8000-00000000000f" });
  assert.equal(opened.length, 1, "no database is opened for a shop that is not on this phone");
});
