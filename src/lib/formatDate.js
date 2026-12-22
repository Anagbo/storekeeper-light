// The one place a date becomes text for a person: day/month/year with a leading zero, 16/11/2026
// (the format on 53). No imports, like formatGhs.js, so messages and the server can use it too.
//
// Accepted: an ISO date ("2026-11-16", read as that calendar day with no time zone shift), an ISO
// date-time ("2026-11-16T10:00:00.000Z", read as a moment, shown as the local day), a Date, or a
// timestamp in milliseconds. Anything else, including "16/11/2026" and invalid dates, gives "".
// Dates stay ISO text in params and records; only the text shown goes through here.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;

function pad(number) {
  return String(number).padStart(2, "0");
}

function fromParts(year, month, day) {
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return "";
  return `${pad(day)}/${pad(month)}/${String(year).padStart(4, "0")}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The weekday then the date, "Thursday 12/11/2026" (the Menu drawer and the wide sidebar). The day
// is the local day of a Date or timestamp; anything formatDate refuses gives "".
export function formatWeekdayDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const text = formatDate(date);
  return text ? `${WEEKDAYS[date.getDay()]} ${text}` : "";
}

// The one place a time of day becomes text for a person: 24-hour HH:mm, 09:30 and 14:05 (wiring
// times_24h). Built by hand, never with Intl or toLocale*, so every phone language shows the same.
// Accepted like formatDate: a Date, a timestamp in milliseconds or an ISO date-time; shown as local
// time. Anything else, including "14:05" and a plain ISO date, gives "".
export function formatTime(value) {
  if (typeof value === "string") {
    if (!ISO_DATE_TIME.test(value)) return "";
  } else if (!(value instanceof Date) && !(typeof value === "number" && Number.isFinite(value))) {
    return "";
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A date range on My money (33, CUSTOM DATE RANGE): "1 Nov – 14 Nov", with the year on both ends when
// From and To are in different years or not in this year ("28 Dec 2025 – 3 Jan 2026"); one day alone
// is "7 Dec". From and To are "yyyy-mm-dd" local days; anything else gives "".
export function formatDayMonthRange(fromKey, toKey, now = new Date()) {
  const digits = (match) => (match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null);
  const from = digits(ISO_DATE.exec(fromKey ?? ""));
  const to = digits(ISO_DATE.exec(toKey ?? ""));
  if (!from || !to || !fromParts(...from) || !fromParts(...to)) return "";
  const withYear = from[0] !== to[0] || from[0] !== now.getFullYear();
  const day = ([year, month, date]) => `${date} ${MONTHS_SHORT[month - 1]}${withYear ? ` ${year}` : ""}`;
  return fromKey === toKey ? day(from) : `${day(from)} – ${day(to)}`;
}

// One "yyyy-mm-dd" local day with its year, always: "8 Dec 2026" (the period named in an exported file).
export function formatDayMonthYear(key) {
  const match = ISO_DATE.exec(key ?? "");
  const [year, month, day] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [];
  return match && fromParts(year, month, day) ? `${day} ${MONTHS_SHORT[month - 1]} ${year}` : "";
}

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// One "yyyy-mm-dd" local day on My money's Sold each day (33): its short weekday ("Wed") and the
// weekday with the day and month ("Wed 11 Nov"). Anything that is not a real day gives "".
function isoDayParts(key) {
  const match = ISO_DATE.exec(key ?? "");
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!fromParts(year, month, day)) return null;
  return { month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

export function formatWeekdayShort(key) {
  const parts = isoDayParts(key);
  return parts ? WEEKDAYS_SHORT[parts.weekday] : "";
}

// The short weekday names by themselves, the week starting on Monday (Busiest days and hours).
export const WEEKDAYS_SHORT_FROM_MONDAY = Object.freeze([...WEEKDAYS_SHORT.slice(1), WEEKDAYS_SHORT[0]]);

// The day of the month alone, "1", "15", "31" (the numbers under thin columns).
export function formatDayOfMonth(key) {
  const parts = isoDayParts(key);
  return parts ? String(parts.day) : "";
}

export function formatWeekdayDayMonth(key) {
  const parts = isoDayParts(key);
  return parts ? `${WEEKDAYS_SHORT[parts.weekday]} ${parts.day} ${MONTHS_SHORT[parts.month - 1]}` : "";
}

export function formatDate(value) {
  if (typeof value === "string") {
    const match = ISO_DATE.exec(value);
    if (match) return fromParts(Number(match[1]), Number(match[2]), Number(match[3]));
    if (!ISO_DATE_TIME.test(value)) return "";
  } else if (!(value instanceof Date) && !(typeof value === "number" && Number.isFinite(value))) {
    return "";
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return fromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}
