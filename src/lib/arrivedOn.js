// The delivery date of Stock arrived: today at most and 60 days back at least, in the phone's local time.
export const DAYS_BACK = 60;
const pad = (number) => String(number).padStart(2, "0");
const dayText = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const startOfDay = (text) => {
  const [year, month, day] = text.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
};

// The limits the date input gets (yyyy-mm-dd), worked out from the clock when called.
export function dateLimits(now = new Date()) {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - DAYS_BACK);
  return { min: dayText(first), max: dayText(now) };
}

// A picked, typed or pasted day pulled back into the limits: a future day becomes today, an older one the
// minimum, an empty or invalid box today. Yyyy-mm-dd text compares in day order.
export function clampDay(text, now = new Date()) {
  const { min, max } = dateLimits(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return max;
  return text > max ? max : text < min ? min : text;
}

// arrivedAt for a typed day: nothing for today, an empty box, a future day or a day more than 60 back.
export function arrivedAtOf(text, now = new Date()) {
  const { min, max } = dateLimits(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text === max || text < min || text > max) return null;
  return startOfDay(text);
}

// The same limits for a time stamp (what Save writes); a phone picker may ignore the input's max.
export function arrivedAtInLimits(arrivedAt, now = Date.now()) {
  if (!Number.isSafeInteger(arrivedAt)) return null;
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const oldest = new Date(today.getFullYear(), today.getMonth(), today.getDate() - DAYS_BACK).getTime();
  return arrivedAt >= oldest && arrivedAt < startOfToday ? arrivedAt : null;
}
