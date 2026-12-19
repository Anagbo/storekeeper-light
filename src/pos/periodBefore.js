import { addDays, daysInRange, localDayKey, parseLocalDay, startOfDay } from "./myMoneyPeriod.js";

// The same date one month earlier, at the same clock time, or null when that month has no such date.
function sameDateMonthBefore(date) {
  const before = new Date(date);
  before.setMonth(before.getMonth() - 1);
  return before.getDate() === date.getDate() ? before : null;
}

/**
 * rules_global.analysis_5_6 point 2: what a period (buildMyMoneyPeriod) is set against. A month goes
 * against the month before it, any other period of N days against the N days just before. When the
 * period has today in it, the one before stops at the same date or weekday and the same clock time as
 * now; a month with no such date runs to its end. All on the device's local calendar.
 *
 * Returns { shown: { from, to }, before: { from, to, start, end } }: the days that name each side
 * ("yyyy-mm-dd"; the shown side ends today when today is in it) and the time range of the one before
 * (start inclusive, end exclusive: the moment itself still counts, as a sale made now does).
 */
export function periodBefore({ kind, from, to }, now = new Date()) {
  const today = localDayKey(now);
  const running = from <= today && today <= to;
  const monthly = kind === "month" || kind === "lastMonth";
  const first = parseLocalDay(from);
  const length = daysInRange(from, to);
  const start = monthly ? new Date(first.getFullYear(), first.getMonth() - 1, 1) : addDays(first, -length);
  const sameMoment = !running ? null : monthly ? sameDateMonthBefore(now) : addDays(now, -length);
  const last = sameMoment ?? addDays(first, -1);
  return {
    shown: { from, to: running ? today : to },
    before: {
      from: localDayKey(start),
      to: localDayKey(last),
      start: start.getTime(),
      end: sameMoment ? sameMoment.getTime() + 1 : startOfDay(first).getTime()
    }
  };
}
