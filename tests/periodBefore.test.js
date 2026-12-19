import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMyMoneyPeriod, daysInRange, PRESET_PERIODS } from "../src/pos/myMoneyPeriod.js";
import { periodBefore } from "../src/pos/periodBefore.js";

// rules_global.analysis_5_6 point 2, every date worked out by hand on a calendar.
const at = (text) => new Date(text).getTime();

// expected: [shown from, shown to, before from, before to, the moment the one before stops]. `cut`: that
// moment still counts; otherwise it is the midnight that ends the last day.
function check(name, now, kind, [from, to, beforeFrom, beforeTo, stop], { custom, cut = true } = {}) {
  test(name, () => {
    const moment = new Date(now);
    const result = periodBefore(buildMyMoneyPeriod(kind, moment, custom), moment);
    assert.deepEqual(result, {
      shown: { from, to },
      before: { from: beforeFrom, to: beforeTo, start: at(`${beforeFrom}T00:00:00`), end: at(stop) + (cut ? 1 : 0) }
    });
  });
}
const whole = { cut: false };
const picked = (from, to, more) => ({ custom: { from, to }, ...more });

// The table of the rule, on Saturday 19 December 2026 at 10:15:30.
const SATURDAY = "2026-12-19T10:15:30";
check("Today: yesterday to the same time", SATURDAY, "day", ["2026-12-19", "2026-12-19", "2026-12-18", "2026-12-18", "2026-12-18T10:15:30"]);
check("This week: last week, Monday to the same weekday and time", SATURDAY, "week", ["2026-12-14", "2026-12-19", "2026-12-07", "2026-12-12", "2026-12-12T10:15:30"]);
check("This month: last month, the 1st to the same date and time", SATURDAY, "month", ["2026-12-01", "2026-12-19", "2026-11-01", "2026-11-19", "2026-11-19T10:15:30"]);
check("Yesterday: the whole day before", SATURDAY, "yesterday", ["2026-12-18", "2026-12-18", "2026-12-17", "2026-12-17", "2026-12-18T00:00:00"], whole);
check("Last week: the whole week before", SATURDAY, "lastWeek", ["2026-12-07", "2026-12-13", "2026-11-30", "2026-12-06", "2026-12-07T00:00:00"], whole);
check("Last month: the whole month before", SATURDAY, "lastMonth", ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31", "2026-11-01T00:00:00"], whole);
check("picked, 6 days that are over: the 6 days just before", SATURDAY, "custom", ["2026-12-10", "2026-12-15", "2026-12-04", "2026-12-09", "2026-12-10T00:00:00"], picked("2026-12-10", "2026-12-15", whole));
check("picked, 10 days to today: the 10 days just before, to the same time", SATURDAY, "custom", ["2026-12-10", "2026-12-19", "2026-11-30", "2026-12-09", "2026-12-09T10:15:30"], picked("2026-12-10", "2026-12-19"));

// Month ends: 31 against 30, 28 and 29.
check("31 December: November has no 31st, so all of it", "2026-12-31T10:00:00", "month", ["2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30", "2026-12-01T00:00:00"], whole);
check("30 November: to 30 October, not the 31st", "2026-11-30T10:00:00", "month", ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-30", "2026-10-30T10:00:00"]);
check("28 March: to 28 February at the same time", "2027-03-28T10:00:00", "month", ["2027-03-01", "2027-03-28", "2027-02-01", "2027-02-28", "2027-02-28T10:00:00"]);
for (const day of ["29", "30", "31"]) {
  check(`${day} March: all 28 days of February`, `2027-03-${day}T10:00:00`, "month", ["2027-03-01", `2027-03-${day}`, "2027-02-01", "2027-02-28", "2027-03-01T00:00:00"], whole);
}

// Leap year 2028.
check("29 March of a leap year: to 29 February at the same time", "2028-03-29T10:00:00", "month", ["2028-03-01", "2028-03-29", "2028-02-01", "2028-02-29", "2028-02-29T10:00:00"]);
check("30 March of a leap year: all 29 days of February", "2028-03-30T10:00:00", "month", ["2028-03-01", "2028-03-30", "2028-02-01", "2028-02-29", "2028-03-01T00:00:00"], whole);
check("on the leap day, Today", "2028-02-29T10:00:00", "day", ["2028-02-29", "2028-02-29", "2028-02-28", "2028-02-28", "2028-02-28T10:00:00"]);
check("on the leap day, This month", "2028-02-29T10:00:00", "month", ["2028-02-01", "2028-02-29", "2028-01-01", "2028-01-29", "2028-01-29T10:00:00"]);
check("the day after the leap day", "2028-03-01T10:00:00", "day", ["2028-03-01", "2028-03-01", "2028-02-29", "2028-02-29", "2028-02-29T10:00:00"]);

// Year start: Friday 1 January 2027 at 00:30.
const NEW_YEAR = "2027-01-01T00:30:00";
check("year start, Today", NEW_YEAR, "day", ["2027-01-01", "2027-01-01", "2026-12-31", "2026-12-31", "2026-12-31T00:30:00"]);
check("year start, This week", NEW_YEAR, "week", ["2026-12-28", "2027-01-01", "2026-12-21", "2026-12-25", "2026-12-25T00:30:00"]);
check("year start, This month", NEW_YEAR, "month", ["2027-01-01", "2027-01-01", "2026-12-01", "2026-12-01", "2026-12-01T00:30:00"]);
check("January, Last month", "2027-01-15T09:00:00", "lastMonth", ["2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30", "2026-12-01T00:00:00"], whole);

// The week starts on Monday.
check("Monday, This week: last Monday only", "2026-12-14T09:00:00", "week", ["2026-12-14", "2026-12-14", "2026-12-07", "2026-12-07", "2026-12-07T09:00:00"]);
check("Sunday, This week: Monday to Sunday", "2026-12-20T09:00:00", "week", ["2026-12-14", "2026-12-20", "2026-12-07", "2026-12-13", "2026-12-13T09:00:00"]);

// The longest range that can be picked, 366 days.
check("picked, 366 days to today", SATURDAY, "custom", ["2025-12-19", "2026-12-19", "2024-12-18", "2025-12-18", "2025-12-18T10:15:30"], picked("2025-12-19", "2026-12-19"));
check("picked, all 366 days of a leap year", "2029-01-10T09:00:00", "custom", ["2028-01-01", "2028-12-31", "2026-12-31", "2027-12-31", "2028-01-01T00:00:00"], picked("2028-01-01", "2028-12-31", whole));

test("at midnight exactly the one before still has its first moment, so it can be read", () => {
  const now = new Date("2026-12-19T00:00:00");
  const { before } = periodBefore(buildMyMoneyPeriod("day", now), now);
  assert.deepEqual([before.start, before.end], [at("2026-12-18T00:00:00"), at("2026-12-18T00:00:00") + 1]);
});

// London: clocks go forward on 29 March 2026 at 01:00 and back on 25 October 2026 at 02:00.
test("clock changes: the same clock time, not the same number of hours", () => {
  const saved = process.env.TZ;
  process.env.TZ = "Europe/London";
  try {
    const range = (text, kind) => {
      const now = new Date(text);
      const { before } = periodBefore(buildMyMoneyPeriod(kind, now), now);
      return [before.start, before.end - 1].map((time) => new Date(time).toISOString());
    };
    assert.equal(new Date("2026-07-01T00:00:00").getTimezoneOffset(), -60, "the zone is in use");
    // On the 23-hour day, against the day before it.
    assert.deepEqual(range("2026-03-29T12:00:00", "day"), ["2026-03-28T00:00:00.000Z", "2026-03-28T12:00:00.000Z"]);
    // The day after: 12:00 on the 23-hour day is 11:00 UTC.
    assert.deepEqual(range("2026-03-30T12:00:00", "day"), ["2026-03-29T00:00:00.000Z", "2026-03-29T11:00:00.000Z"]);
    // 01:30 was skipped on the 29th; the clock then said 02:30 (01:30 UTC).
    assert.deepEqual(range("2026-03-30T01:30:00", "day"), ["2026-03-29T00:00:00.000Z", "2026-03-29T01:30:00.000Z"]);
    // A week in summer time against one in winter time.
    assert.deepEqual(range("2026-04-01T09:00:00", "week"), ["2026-03-23T00:00:00.000Z", "2026-03-25T09:00:00.000Z"]);
    // Against the 25-hour day: it starts in summer time and 12:00 is in winter time.
    assert.deepEqual(range("2026-10-26T12:00:00", "day"), ["2026-10-24T23:00:00.000Z", "2026-10-25T12:00:00.000Z"]);
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test("every day of four years: the one before starts at midnight, is never empty, never reaches the one shown", () => {
  for (let day = 0; day < 4 * 366; day += 1) {
    const now = new Date(2026, 0, 1 + day, 17, 45);
    for (const kind of PRESET_PERIODS) {
      const period = buildMyMoneyPeriod(kind, now);
      const { shown, before } = periodBefore(period, now);
      const at = `${kind} on ${now.toDateString()}`;
      assert.equal(before.start, new Date(`${before.from}T00:00:00`).getTime(), at);
      assert.ok(before.start < before.end && before.end <= period.start, at);
      assert.ok(daysInRange(before.from, before.to) > 0, at);
      // The same number of days on both sides, but for months of different lengths.
      const [shownDays, beforeDays] = [daysInRange(shown.from, shown.to), daysInRange(before.from, before.to)];
      if (kind === "month") assert.equal(beforeDays, Math.min(shownDays, new Date(period.start - 1).getDate()), at);
      else if (kind !== "lastMonth") assert.equal(beforeDays, shownDays, at);
    }
  }
});
