import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { correctDebtBalance, recordManualDebt } from "../src/db/debtLedger.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { getOutstandingDebtPesewas } from "../src/lib/money.js";
import { loadAllUnpaidDebts, loadOwedByAge } from "../src/pos/owed.js";
import { owedByAge } from "../src/pos/owedByAge.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { owedOnSale } from "../src/pos/returns/returnRules.js";
import { deriveBalances } from "../src/utils/derivedBalances.js";
import { productIdFor, sale, saleLine } from "./helpers/builders.js";

// The counting behind Who owes you, by how long (rules_global.group_c point 5), worked out by hand. Today is
// Saturday 19 December 2026, 10:15. First the rule alone, then with records the app's own saves write.
const NOW = new Date("2026-12-19T10:15:00").getTime();
const at = (text) => new Date(text).getTime();

const credit = (pesewas, day, more = {}) => ({ type: "installment_sale", customerId: "c-ama", signedAmountPesewas: pesewas, createdAt: at(`${day}T12:00:00`), ...more });
const ama = (pesewas) => [{ id: "c-ama", customerId: "c-ama", name: "Ama", pesewas }];
// The bands as [over 90, 31 to 90, 8 to 30, 7 or less], and who is listed where.
const amounts = (result) => result.bands.map((band) => band.pesewas);
const listed = (result) => result.bands.flatMap((band) => band.people.map(({ name, pesewas, sinceDay }) => [band.id, name, pesewas, sinceDay]));

test("the bands are oldest first", () => {
  assert.deepEqual(owedByAge([], [], NOW), { totalPesewas: 0, uncounted: 0, bands: ["over90", "to90", "to30", "to7"].map((id) => ({ id, pesewas: 0, people: [] })) });
});

test("one credit, no payment: all of it in the band of its day", () => {
  const result = owedByAge(ama(5_000), [credit(5_000, "2026-12-01")], NOW);
  assert.deepEqual(amounts(result), [0, 0, 5_000, 0]);
  assert.deepEqual(listed(result), [["to30", "Ama", 5_000, "2026-12-01"]]);
  assert.equal(result.uncounted, 0);
});

test("two credits and a part payment: the payment came off the oldest; a row in both bands, each with its part", () => {
  // 100.00 in August and 40.00 on Thursday, 70.00 paid: 30.00 of August is left.
  const records = [credit(10_000, "2026-08-10"), credit(4_000, "2026-12-17")];
  const result = owedByAge(ama(7_000), records, NOW);
  assert.deepEqual(amounts(result), [3_000, 0, 0, 4_000]);
  assert.deepEqual(listed(result), [["over90", "Ama", 3_000, "2026-08-10"], ["to7", "Ama", 4_000, "2026-12-17"]]);
  assert.deepEqual(owedByAge(ama(7_000), [...records].reverse(), NOW), result, "the order of the records does not matter");
});

test("one person in two groups: each group has their own part, the oldest day of it, and the parts add up (phone_download (b))", () => {
  // 10.50 in 8 to 30 days, from two credits, and 7.50 in 7 days or less.
  const records = [credit(600, "2026-12-01"), credit(450, "2026-12-05"), credit(750, "2026-12-16")];
  const result = owedByAge(ama(1_800), records, NOW);
  assert.deepEqual(listed(result), [["to30", "Ama", 1_050, "2026-12-01"], ["to7", "Ama", 750, "2026-12-16"]]);
  assert.deepEqual(amounts(result), [0, 0, 1_050, 750]);
  assert.equal(listed(result).reduce((sum, [, , pesewas]) => sum + pesewas, 0), 1_800);
});

test("a payment of exactly the oldest credit: that credit is gone", () => {
  const result = owedByAge(ama(4_000), [credit(10_000, "2026-08-10"), credit(4_000, "2026-12-17")], NOW);
  assert.deepEqual(amounts(result), [0, 0, 0, 4_000]);
  assert.deepEqual(listed(result), [["to7", "Ama", 4_000, "2026-12-17"]]);
});

test("Taken on is the day of an added debt, not the day it was typed in", () => {
  const result = owedByAge(ama(5_000), [credit(5_000, "2026-12-19", { type: "manual_debt", takenOn: "2026-05-02" })], NOW);
  assert.deepEqual(listed(result), [["over90", "Ama", 5_000, "2026-05-02"]]);
  // It is also older than a sale saved before it.
  const both = [credit(5_000, "2026-12-19", { type: "manual_debt", takenOn: "2026-05-02" }), credit(2_000, "2026-11-30")];
  assert.deepEqual(amounts(owedByAge(ama(3_000), both, NOW)), [1_000, 0, 2_000, 0]);
});

test("an undone payment is no new credit; payments and corrections are no credit either", () => {
  const records = [
    credit(5_000, "2026-08-10"),
    credit(5_000, "2026-12-19", { type: "income_reversal" }),
    credit(-1_000, "2026-12-18", { type: "debt_adjustment" }),
    { type: "income", customerId: "c-ama", amountPesewas: 9_000, createdAt: NOW }
  ];
  assert.deepEqual(listed(owedByAge(ama(4_000), records, NOW)), [["over90", "Ama", 4_000, "2026-08-10"]]);
});

test("records that do not add up: the rest is in the oldest band with no date, and is reported", () => {
  const result = owedByAge([...ama(5_000), { id: "unnamed:d-1", customerId: "", name: "Old", pesewas: 700 }], [credit(2_000, "2026-12-18")], NOW);
  assert.deepEqual(amounts(result), [3_700, 0, 0, 2_000]);
  assert.deepEqual(listed(result), [["over90", "Ama", 3_000, ""], ["over90", "Old", 700, ""], ["to7", "Ama", 2_000, "2026-12-18"]]);
  assert.equal(result.uncounted, 2);
  // A credit with no day at all cannot be placed: the same.
  const undated = owedByAge(ama(2_000), [credit(2_000, "2026-12-18", { createdAt: undefined })], NOW);
  assert.deepEqual([amounts(undated), undated.uncounted], [[2_000, 0, 0, 0], 1]);
});

test("nothing owed, or less than nothing: not listed and not counted", () => {
  const owed = [{ id: "a", customerId: "a", name: "A", pesewas: 0 }, { id: "b", customerId: "b", name: "B", pesewas: -500 }, ...ama(100)];
  const result = owedByAge(owed, [credit(100, "2026-12-18"), credit(900, "2026-12-18", { customerId: "b" })], NOW);
  assert.deepEqual([result.totalPesewas, listed(result)], [100, [["to7", "Ama", 100, "2026-12-18"]]]);
});

test("biggest balance first in a band, the same balance by name", () => {
  const people = [["Kofi", 500], ["Esi", 900], ["Ama", 500]].map(([name, pesewas]) => ({ id: name, customerId: name, name, pesewas }));
  const records = people.map(({ customerId, pesewas }) => credit(pesewas, "2026-12-18", { customerId }));
  assert.deepEqual(listed(owedByAge(people, records, NOW)).map(([, name]) => name), ["Esi", "Ama", "Kofi"]);
});

test("the edges are whole calendar days: 7 and 8, 30 and 31, 90 and 91, at 23:59 and at 00:00", () => {
  const days = { "2026-12-19": "to7", "2026-12-12": "to7", "2026-12-11": "to30", "2026-11-19": "to30", "2026-11-18": "to90", "2026-09-20": "to90", "2026-09-19": "over90", "2026-12-20": "to7" };
  for (const [day, band] of Object.entries(days)) {
    for (const time of ["00:00:00", "23:59:59"]) {
      for (const now of ["00:00:00", "23:59:59"]) {
        const [row] = listed(owedByAge(ama(100), [credit(100, day, { createdAt: at(`${day}T${time}`) })], at(`2026-12-19T${now}`)));
        assert.deepEqual(row, [band, "Ama", 100, day], `${day} ${time}, read at ${now}`);
      }
    }
  }
});

test("a day the clocks change is one day", () => {
  const saved = process.env.TZ;
  process.env.TZ = "Europe/London";
  try {
    // 25 October 2026 has 25 hours and 29 March 2026 has 23.
    for (const [now, seven, eight] of [["2026-10-31", "2026-10-24", "2026-10-23"], ["2026-04-04", "2026-03-28", "2026-03-27"]]) {
      assert.notEqual(new Date(`${now}T12:00:00`).getTimezoneOffset(), new Date(`${seven}T12:00:00`).getTimezoneOffset(), "the clocks did change");
      for (const time of ["00:00:00", "23:59:59"]) {
        const bandFrom = (day) => listed(owedByAge(ama(100), [credit(100, day, { createdAt: at(`${day}T${time}`) })], at(`${now}T00:30:00`)))[0][0];
        assert.deepEqual([bandFrom(seven), bandFrom(eight)], ["to7", "to30"], `${now}, ${time}`);
      }
    }
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test("random shops: the bands add up to the total, the rows of a band to the band, the parts of a person to their balance, and the oldest is paid first", () => {
  let seed = 41;
  const random = (limit) => { seed = (seed * 48_271) % 2_147_483_647; return seed % limit; };
  for (let shop = 0; shop < 200; shop += 1) {
    const owed = [];
    const records = [];
    let expectedUncounted = 0;
    for (let index = 0; index < 1 + random(8); index += 1) {
      const customerId = `c-${index}`;
      // Credits by age in days, paid off one by one from the oldest: a second way to the same split.
      const credits = Array.from({ length: random(5) }, () => ({ age: random(130), pesewas: 1 + random(9_000) })).sort((a, b) => b.age - a.age);
      for (const { age, pesewas } of credits) records.push(credit(pesewas, "2026-12-19", { customerId, createdAt: new Date(2026, 11, 19 - age, random(24), random(60)).getTime() }));
      // Now and then a balance above all the credits there are.
      const extra = random(6) === 0 ? 1 + random(500) : 0;
      let paid = extra ? 0 : random(1 + credits.reduce((sum, { pesewas }) => sum + pesewas, 0));
      const open = credits.map((item) => { const off = Math.min(paid, item.pesewas); paid -= off; return { ...item, left: item.pesewas - off }; }).filter(({ left }) => left > 0);
      if (extra) expectedUncounted += 1;
      owed.push({ id: customerId, customerId, name: customerId, pesewas: open.reduce((sum, { left }) => sum + left, 0) + extra, open, extra });
    }
    const expected = [0, 0, 0, 0];
    for (const { open, extra } of owed) {
      expected[0] += extra;
      for (const { age, left } of open) expected[age > 90 ? 0 : age > 30 ? 1 : age > 7 ? 2 : 3] += left;
    }
    const result = owedByAge(owed, records, NOW);
    const total = owed.reduce((sum, { pesewas }) => sum + pesewas, 0);
    assert.deepEqual(amounts(result), expected, `shop ${shop}`);
    assert.equal(amounts(result).reduce((sum, pesewas) => sum + pesewas, 0), total);
    assert.equal(result.totalPesewas, total);
    assert.equal(result.uncounted, expectedUncounted);
    for (const band of result.bands) {
      assert.equal(band.people.reduce((sum, { pesewas }) => sum + pesewas, 0), band.pesewas, `shop ${shop}: the rows of ${band.id} add up to it`);
      assert.equal(new Set(band.people.map(({ id }) => id)).size, band.people.length, "once in a band");
    }
    for (const { name, pesewas } of owed) assert.equal(listed(result).filter((row) => row[1] === name).reduce((sum, row) => sum + row[2], 0), pesewas, `shop ${shop}: the parts of ${name}`);
  }
});

// Returns (2.5.0): ten pieces of 10.00 in August and four in December, on one debt.
const pieces = (id, day, quantity) => sale({
  id, type: "credit_sale", paymentType: "credit", customerId: "c-ama", debtId: "debt", createdAt: at(`${day}T12:00:00`), amountPesewas: quantity * 1_000,
  creditExtendedPesewas: quantity * 1_000, signedAmountPesewas: quantity * 1_000, items: [saleLine({ quantity, unitPricePesewas: 1_000 }, { saved: true })]
});
const giveBack = (id, sold, quantity, offDebtPesewas = quantity * 1_000) => ({
  id, ...returnRecord({
    sale: sold, offDebtPesewas, paidBackPesewas: quantity * 1_000 - offDebtPesewas, paidBackMethod: "cash", now: NOW - 1_000,
    lines: [{ lineIndex: 0, productId: productIdFor(1), quantityMilli: quantity * 1_000, refundPesewas: quantity * 1_000, destination: "shelf" }]
  })
});

test("a return comes off its own sale: the bands are what owedOnSale says of each sale, and the total stays", () => {
  const [august, december] = [pieces("august", "2026-08-10", 10), pieces("december", "2026-12-17", 4)];
  const paid = { id: "paid", type: "payment", customerId: "c-ama", debtId: "debt", amountPesewas: 3_000, signedAmountPesewas: -3_000, createdAt: NOW - 5_000 };
  const older = giveBack("r-1", august, 2);
  const newer = giveBack("r-2", december, 3);
  const undo = { id: "u-2", ...returnUndoRecord({ returned: newer, now: NOW }) };
  for (const [what, returns, expected] of [
    ["none", [], [7_000, 4_000]],
    ["the older sale", [older], [5_000, 4_000]],
    ["the newer sale", [newer], [7_000, 1_000]],
    ["both", [older, newer], [5_000, 1_000]],
    ["all of the newer sale", [giveBack("r-3", december, 4)], [7_000, 0]],
    ["one that was undone", [newer, undo], [7_000, 4_000]],
    ["one that was refused", [{ ...newer, refused: true }], [7_000, 4_000]]
  ]) {
    const transactions = [august, december, ...returns];
    const records = { transactions, payments: [paid] };
    const owed = deriveBalances(records).byDebt.get("debt");
    const result = owedByAge(ama(owed), transactions, NOW);
    assert.deepEqual([amounts(result)[0], amounts(result)[3]], expected, what);
    assert.deepEqual([owedOnSale(august, records), owedOnSale(december, records)], expected, `${what}: owedOnSale`);
    assert.deepEqual([result.totalPesewas, result.uncounted], [expected[0] + expected[1], 0], `${what}: the total`);
    assert.equal(listed(result).length, expected.filter(Boolean).length, `${what}: nobody is listed with nothing`);
  }
});

// With the app's own saves.
beforeEach(async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  await Promise.all([db.debts, db.customers, db.transactions, db.payments].map((table) => table.clear()));
});
after(async () => {
  mock.timers.reset();
  db.close();
  appDb.close();
});

const sell = (name, amountPesewas, day, more = {}) => recordCreditSale({ name, phone: "0244000111", amountPesewas, now: at(`${day}T09:00:00`), ...more });
const collect = (debtId, amountPesewas, now) => recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas }], now });
async function stillOwed(result) {
  const total = getOutstandingDebtPesewas(await loadAllUnpaidDebts());
  assert.equal(result.totalPesewas, total, "Still owed to you now");
  assert.equal(amounts(result).reduce((sum, pesewas) => sum + pesewas, 0), total, "the bands add up to it");
  assert.equal(result.uncounted, 0);
}

test("saved records: a part payment, then undone: the old credit comes back, not a new one", async () => {
  const { customerId, debtId } = await sell("Ama", 10_000, "2026-08-10");
  await sell("Ama", 4_000, "2026-12-17", { customerId });
  const { collectionId } = await collect(debtId, 10_000, NOW - 5_000);
  const paid = await loadOwedByAge();
  assert.deepEqual([amounts(paid), listed(paid)], [[0, 0, 0, 4_000], [["to7", "Ama", 4_000, "2026-12-17"]]]);
  await stillOwed(paid);
  await undoDebtCollection({ collectionId, now: NOW });
  const undone = await loadOwedByAge();
  assert.deepEqual([amounts(undone), listed(undone)], [[10_000, 0, 0, 4_000], [["over90", "Ama", 10_000, "2026-08-10"], ["to7", "Ama", 4_000, "2026-12-17"]]]);
  await stillOwed(undone);
});

test("saved records: goods returned come off the oldest credit (a stated limit)", async () => {
  const { customerId, debtId } = await sell("Ama", 10_000, "2026-08-10");
  await sell("Ama", 4_000, "2026-12-17", { customerId });
  const { updatedAt } = await db.debts.get(debtId);
  // The goods of Thursday came back: August is what becomes smaller.
  await correctDebtBalance({ debtId, expectedUpdatedAt: updatedAt, newBalancePesewas: 10_000, reasonCode: "returned_goods", now: NOW });
  const result = await loadOwedByAge();
  assert.deepEqual(amounts(result), [6_000, 0, 0, 4_000]);
  await stillOwed(result);
});

test("saved records: an installment plan, an added debt with Taken on and money paid at the sale", async () => {
  const plan = { isInstallmentPlan: true, installmentAmount: 2_000, frequency: "monthly", nextDueDate: "2026-12-01", installmentsRemaining: 4 };
  const kofi = await sell("Kofi", 10_000, "2026-11-01", { initialPaymentPesewas: 2_000, installmentPlan: plan });
  await collect(kofi.debtId, 2_000, at("2026-12-01T09:00:00"));
  await recordManualDebt({ name: "Esi", amountPesewas: 3_000, takenOn: "2026-05-02", now: NOW });
  const paidOff = await sell("Yaw", 900, "2026-11-01");
  await collect(paidOff.debtId, 900, at("2026-12-01T09:00:00"));
  const result = await loadOwedByAge();
  assert.deepEqual(listed(result), [["over90", "Esi", 3_000, "2026-05-02"], ["to90", "Kofi", 6_000, "2026-11-01"]]);
  assert.deepEqual(amounts(result), [3_000, 6_000, 0, 0]);
  await stillOwed(result);
  assert.equal(JSON.stringify(result).includes("244000111"), false, "no phone number");
});

test("saved records: a return on the newer sale, and its undo, which names no person", async () => {
  const [august, december] = [pieces("august", "2026-08-10", 10), pieces("december", "2026-12-17", 4)];
  const back = giveBack("r-1", december, 3);
  await db.customers.put({ id: "c-ama", name: "Ama" });
  await db.debts.put({ id: "debt", customerId: "c-ama", customerName: "Ama", status: "unpaid", amountPesewas: 11_000 });
  await db.transactions.bulkPut([august, december, back]);
  const returned = await loadOwedByAge();
  assert.deepEqual(listed(returned), [["over90", "Ama", 10_000, "2026-08-10"], ["to7", "Ama", 1_000, "2026-12-17"]]);
  await stillOwed(returned);
  await db.transactions.put({ id: "u-1", ...returnUndoRecord({ returned: back, now: NOW }) });
  await db.debts.update("debt", { amountPesewas: 14_000 });
  const undone = await loadOwedByAge();
  assert.deepEqual(amounts(undone), [10_000, 0, 0, 4_000]);
  await stillOwed(undone);
});

test("the records of the people are read once, by the customer index, and the undos of returns by their type", async () => {
  await sell("Ama", 10_000, "2026-08-10");
  await sell("Kofi", 10_000, "2026-08-10");
  const { where, toArray } = db.transactions;
  const reads = [];
  db.transactions.where = function countedWhere(index) { reads.push(index); return where.call(this, index); };
  db.transactions.toArray = function countedAll() { reads.push("all"); return toArray.call(this); };
  try {
    await loadOwedByAge();
  } finally {
    db.transactions.where = where;
    db.transactions.toArray = toArray;
  }
  assert.deepEqual(reads, ["customerId", "type"]);
});
