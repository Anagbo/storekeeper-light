import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { combineShopMoney, loadCombinedMoney, NOT_IN_TOTAL, shopMoneyFigures } from "../src/pos/combinedMoney.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { sale } from "./helpers/builders.js";

// rules_global.all_shops_charts point 2 (My money 33, All shops): each shop's days from the records already read,
// and their sum. Every figure here was added up by hand.

const PERIOD = buildMyMoneyPeriod("week", new Date("2026-11-18T15:00:00")); // Mon 16 Nov to Sun 22 Nov
const at = (text) => new Date(text).getTime();
const sold = (id, when, amountPesewas, fields = {}) => sale({ id, createdAt: at(when), amountPesewas, ...fields });
const read = (transactions, currency = "GHS") => ({ found: true, currency, transactions, products: [], sync: { lastPullAt: null, pullPending: false }, record: {} });
const combine = (entries, options = {}) => combineShopMoney(entries, { openCurrency: "GHS", period: PERIOD, ...options });
const amounts = (dailySales) => dailySales.days.map(({ pesewas }) => pesewas);

// Accra: Monday 10.00 and 5.00 on credit, Wednesday 3.00. Kumasi: Monday 2.00, Sunday 7.00 just before midnight.
const ACCRA = [
  sold("a1", "2026-11-16T09:00:00", 1000),
  sold("a2", "2026-11-16T18:00:00", 500, { paymentType: "credit", cashReceivedPesewas: 200 }),
  sold("a3", "2026-11-18T10:00:00", 300)
];
const KUMASI = [sold("k1", "2026-11-16T12:00:00", 200), sold("k2", "2026-11-22T23:59:59", 700)];
const accra = { id: "a", name: "Accra", open: true, read: read(ACCRA) };
const kumasi = { id: "k", name: "Kumasi", read: read(KUMASI) };

test("one shop's figures hold its days; without a period they hold none", () => {
  const { dailySales, summary } = shopMoneyFigures(ACCRA, [], PERIOD);
  assert.deepEqual(dailySales.days.map(({ day }) => day), ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
  assert.deepEqual(amounts(dailySales), [1500, 0, 300, 0, 0, 0, 0], "a credit sale counts whole on its day");
  assert.equal(summary.sales, 1800);
  assert.equal(shopMoneyFigures(ACCRA).dailySales, null);
});

test("two shops: each day is the sum of the shops' days, and the days add up to Sales", () => {
  const combined = combine([accra, kumasi]);
  assert.deepEqual(amounts(combined.dailySales), [1700, 0, 300, 0, 0, 0, 700]);
  assert.equal(combined.summary.sales, 2700);
  assert.equal(combined.dailySales.total, 2700);
  assert.equal(combined.dailySales.matches, true);
});

test("a shop with no sales adds nothing; only shops with no sales give every day at 0", () => {
  const empty = { id: "e", name: "Tema", read: read([]) };
  assert.deepEqual(amounts(combine([accra, empty, kumasi]).dailySales), [1700, 0, 300, 0, 0, 0, 700]);
  const none = combine([{ ...empty, open: true }]);
  assert.deepEqual(amounts(none.dailySales), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(none.dailySales.matches, true);
});

test("a shop in another currency and shops that are not on this phone, parked or not readable are in no day", () => {
  const big = [sold("x", "2026-11-17T09:00:00", 900000)];
  const combined = combine([
    accra,
    { id: "l", name: "Lagos", read: read(big, "NGN") },
    { id: "t", name: "Takoradi", read: null },
    { id: "g", name: "Gone", read: { found: false, shopId: "g" } },
    { id: "p", name: "Old local", parked: true, read: read(big) },
    { id: "f", name: "Broken", failed: true, read: null },
    kumasi
  ]);
  assert.deepEqual(combined.rows.map(({ reason }) => reason), [null, NOT_IN_TOTAL.currency, NOT_IN_TOTAL.notOnPhone, NOT_IN_TOTAL.notOnPhone, NOT_IN_TOTAL.parked, NOT_IN_TOTAL.failed, null]);
  assert.deepEqual(amounts(combined.dailySales), [1700, 0, 300, 0, 0, 0, 700]);
  assert.equal(combined.dailySales.total, combined.summary.sales);
});

test("no shop included (the open shop's currency is not known): no days at all", () => {
  const combined = combine([accra, kumasi], { openCurrency: null });
  assert.equal(combined.includedCount, 0);
  assert.equal(combined.dailySales, null);
});

test("an undone sale is taken off its own day, in its own shop, also when it was undone after the period", () => {
  const combined = combine([
    { ...accra, read: read([...ACCRA, { id: "r", type: "income_reversal", reversalOfTransactionId: "a1", amountPesewas: 1000, createdAt: at("2026-11-25T09:00:00") }]) },
    kumasi
  ]);
  assert.deepEqual(amounts(combined.dailySales), [700, 0, 300, 0, 0, 0, 700]);
  assert.equal(combined.summary.sales, 1700);
  assert.equal(combined.dailySales.matches, true);
});

test("every shop is read and counted for the one period object of the screen", async () => {
  const ranges = [];
  const shops = [{ id: "a", name: "Accra" }, { id: "k", name: "Kumasi" }, { id: "e", name: "Tema" }];
  const byId = { a: ACCRA, k: KUMASI, e: [] };
  // The days can come only from this object: its first day is read once per shop for them.
  let asked = 0;
  const period = { ...PERIOD, get from() { asked += 1; return PERIOD.from; } };
  const combined = await loadCombinedMoney({
    period,
    shops,
    openId: "a",
    openDatabase: {},
    read: async (id, range) => { ranges.push([id, range]); return read(byId[id]); }
  });
  assert.equal(combined.period, period);
  assert.deepEqual(ranges, ["a", "k", "e"].map((id) => [id, { start: PERIOD.start, end: PERIOD.end }]), "one read per shop");
  assert.equal(asked, 3);
  const days = combined.rows.map(({ figures }) => figures.dailySales.days.map(({ day }) => day));
  assert.deepEqual(days[1], days[0]);
  assert.deepEqual(days[2], days[0]);
  assert.deepEqual(amounts(combined.dailySales), [1700, 0, 300, 0, 0, 0, 700]);
});
