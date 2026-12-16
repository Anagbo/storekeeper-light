import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { arrivedAtInLimits, arrivedAtOf, clampDay, dateLimits } from "../src/lib/arrivedOn.js";
import { freshShop } from "./helpers/roleApp.js";

// Stock arrived, the delivery date: today at most, 60 days back at least, in the phone's local day.
// The input's min and max are one guard; Save checks the same limits again (a phone picker may ignore max).
let m;
beforeEach(async () => {
  ({ m } = await freshShop());
});

const at = (year, month, day, hour, minute, second = 0) => new Date(year, month - 1, day, hour, minute, second);
const start = (year, month, day) => new Date(year, month - 1, day).getTime();
// Just before and just after local midnight, and noon.
const CLOCKS = [at(2026, 12, 16, 23, 59, 59), at(2026, 12, 17, 0, 0, 1), at(2026, 12, 16, 12, 0)];

test("input limits follow the local day: max is today, min is 60 days back", () => {
  assert.deepEqual(dateLimits(CLOCKS[0]), { min: "2026-10-17", max: "2026-12-16" });
  assert.deepEqual(dateLimits(CLOCKS[1]), { min: "2026-10-18", max: "2026-12-17" });
});

test("limits are zero-padded yyyy-mm-dd of the local day, in any time zone", () => {
  const saved = process.env.TZ;
  try {
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"]) {
      process.env.TZ = zone;
      for (const now of CLOCKS) {
        const { min, max } = dateLimits(now);
        assert.match(min, /^\d{4}-\d{2}-\d{2}$/);
        assert.match(max, /^\d{4}-\d{2}-\d{2}$/);
        const local = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        assert.equal(max, local(now), zone);
        assert.equal(min, local(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60)), zone);
      }
    }
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test("a future, older, empty or invalid day is clamped back; today, yesterday and exactly 60 days back stay", () => {
  for (const now of CLOCKS) {
    const { min, max } = dateLimits(now);
    const dayOf = (offset) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    assert.equal(clampDay(dayOf(1), now), max, "tomorrow");
    assert.equal(clampDay("2099-12-31", now), max, "far future");
    assert.equal(clampDay(dayOf(-61), now), min, "61 days back");
    assert.equal(clampDay("", now), max, "empty");
    assert.equal(clampDay("16/12/2026", now), max, "not yyyy-mm-dd");
    assert.equal(clampDay(max, now), max);
    assert.equal(clampDay(dayOf(-1), now), dayOf(-1));
    assert.equal(clampDay(min, now), min);
  }
});

test("typed day: tomorrow, 61 days back, today and empty write nothing; yesterday and exactly 60 days back are kept", () => {
  for (const now of CLOCKS) {
    const { min, max } = dateLimits(now);
    const dayOf = (offset) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    assert.equal(arrivedAtOf(dayOf(1), now), null, "tomorrow");
    assert.equal(arrivedAtOf(dayOf(-61), now), null, "61 days back");
    assert.equal(arrivedAtOf(max, now), null, "today");
    assert.equal(arrivedAtOf("", now), null, "empty box");
    assert.equal(arrivedAtOf("tomorrow", now), null, "not a date");
    assert.equal(arrivedAtOf(dayOf(-1), now), new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime(), "yesterday");
    assert.equal(arrivedAtOf(min, now), new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60).getTime(), "exactly 60 days back");
  }
});

test("time stamp: the same edges for what Save writes, with the clock either side of midnight", () => {
  for (const now of CLOCKS) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dayBefore = (count) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - count).getTime();
    assert.equal(arrivedAtInLimits(today + 86_400_000, now.getTime()), null, "tomorrow");
    assert.equal(arrivedAtInLimits(today, now.getTime()), null, "today");
    assert.equal(arrivedAtInLimits(now.getTime() + 60_000, now.getTime()), null, "a minute ahead");
    assert.equal(arrivedAtInLimits(dayBefore(61), now.getTime()), null, "61 days back");
    assert.equal(arrivedAtInLimits(dayBefore(1), now.getTime()), dayBefore(1), "yesterday");
    assert.equal(arrivedAtInLimits(dayBefore(60), now.getTime()), dayBefore(60), "exactly 60 days back");
    for (const bad of [null, undefined, "x", 1.5, NaN, Infinity]) assert.equal(arrivedAtInLimits(bad, now.getTime()), null);
  }
});

test("Save writes no arrivedAt for tomorrow or 61 days back, and the line is saved as arrived today", async () => {
  const bread = await m.products.createProduct({ name: "Bread", price: "5", stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: null } });
  const now = at(2026, 12, 16, 23, 59, 59).getTime();
  const line = [{ productId: bread.id, quantityMilli: 1000 }];
  const tomorrow = await m.stock.recordStockArrived({ lines: line, now, arrivedAt: start(2026, 12, 17) });
  const old = await m.stock.recordStockArrived({ lines: line, now, arrivedAt: start(2026, 10, 16) });
  assert.equal([...tomorrow, ...old].some((event) => "arrivedAt" in event), false);
  assert.deepEqual([...tomorrow, ...old].map((event) => event.createdAt), [now, now]);
  const edge = await m.stock.recordStockArrived({ lines: line, now, arrivedAt: start(2026, 10, 17) });
  assert.equal(edge[0].arrivedAt, start(2026, 10, 17), "exactly 60 days back is kept");
  // One second later (after midnight) the same day is 61 days back and the old "tomorrow" is today.
  const later = at(2026, 12, 17, 0, 0, 1).getTime();
  const lateEdge = await m.stock.recordStockArrived({ lines: line, now: later, arrivedAt: start(2026, 10, 17) });
  const lateToday = await m.stock.recordStockArrived({ lines: line, now: later, arrivedAt: start(2026, 12, 17) });
  assert.equal("arrivedAt" in lateEdge[0], false);
  assert.equal("arrivedAt" in lateToday[0], false);
  assert.equal((await m.db.products.get(bread.id)).onHandMilli, 5000, "the stock of all five saves counts");
});
