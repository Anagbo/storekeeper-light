// M2a item 1: one period object for every figure on My money (33). Each choice (Today, This week,
// This month, Yesterday, Last week, Last month, Pick dates) becomes the same thing: a From and a To
// day on the device's local calendar, and the time range from the start of From to the end of To
// (start inclusive, end exclusive at the next local midnight). The week starts on Monday, as before.

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MAX_RANGE_DAYS = 366;
export const PRESET_PERIODS = ["day", "week", "month", "yesterday", "lastWeek", "lastMonth"];

function pad(number) {
  return String(number).padStart(2, "0");
}

// "yyyy-mm-dd" of a local day (the value of an input type date).
export function localDayKey(date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The local Date at midnight of a "yyyy-mm-dd" day, or null when it is not a real day.
export function parseLocalDay(key) {
  if (typeof key !== "string" || !ISO_DAY.test(key)) return null;
  // A date-time with no zone is local time; a day that does not exist (30/02) rolls over and is refused.
  const date = new Date(`${key}T00:00:00`);
  return Number.isFinite(date.getTime()) && localDayKey(date) === key ? date : null;
}

export function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// The number of calendar days from From to To, both counted (clock changes do not matter).
export function daysInRange(fromKey, toKey) {
  const from = parseLocalDay(fromKey);
  const to = parseLocalDay(toKey);
  if (!from || !to) return 0;
  return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
    Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86400000) + 1;
}

/**
 * Why a picked range cannot be used, or null when it can: "missing" (a field is empty or not a day),
 * "future" (after today), "order" (From after To), "tooLong" (more than 366 days).
 */
export function customRangeProblem(fromKey, toKey, now = new Date()) {
  const from = parseLocalDay(fromKey);
  const to = parseLocalDay(toKey);
  if (!from || !to) return "missing";
  const today = localDayKey(now);
  if (fromKey > today || toKey > today) return "future";
  if (fromKey > toKey) return "order";
  if (daysInRange(fromKey, toKey) > MAX_RANGE_DAYS) return "tooLong";
  return null;
}

function fromDays(kind, fromDate, toDate) {
  const start = startOfDay(fromDate);
  const end = addDays(startOfDay(toDate), 1);
  return { kind, from: localDayKey(start), to: localDayKey(toDate), start: start.getTime(), end: end.getTime() };
}

/**
 * The period object {kind, from, to, start, end} for a choice. `kind` is one of PRESET_PERIODS or
 * "custom" (then `custom` is {from, to} as "yyyy-mm-dd"). Throws on a custom range that cannot be used.
 */
export function buildMyMoneyPeriod(kind, now = new Date(), custom = {}) {
  const today = startOfDay(now);
  if (kind === "day") return fromDays(kind, today, today);
  if (kind === "yesterday") {
    const day = addDays(today, -1);
    return fromDays(kind, day, day);
  }
  if (kind === "week" || kind === "lastWeek") {
    const monday = addDays(today, -((today.getDay() + 6) % 7) - (kind === "lastWeek" ? 7 : 0));
    return fromDays(kind, monday, addDays(monday, 6));
  }
  if (kind === "month" || kind === "lastMonth") {
    const offset = kind === "lastMonth" ? -1 : 0;
    const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    const last = new Date(today.getFullYear(), today.getMonth() + offset + 1, 0);
    return fromDays(kind, first, last);
  }
  if (kind === "custom") {
    const problem = customRangeProblem(custom.from, custom.to, now);
    if (problem) throw new RangeError(`This date range cannot be used (${problem}).`);
    return fromDays(kind, parseLocalDay(custom.from), parseLocalDay(custom.to));
  }
  throw new TypeError(`Unknown My money period: ${kind}`);
}

// The period without the days still to come (This week and This month end later): the same object when it ends today or
// before. For the exported files; the screens show the whole period.
export function upToToday(period, now = new Date()) {
  return period.to > localDayKey(now) ? fromDays(period.kind, parseLocalDay(period.from), startOfDay(now)) : period;
}

// A period given as a kind ("day", "week" ...) or as a period object becomes the period object.
export function toMyMoneyPeriod(period, now = new Date()) {
  if (period && typeof period === "object") {
    if (!Number.isFinite(period.start) || !Number.isFinite(period.end) || period.end <= period.start) {
      throw new TypeError("A My money period needs a start before its end.");
    }
    return period;
  }
  return buildMyMoneyPeriod(period, now);
}
