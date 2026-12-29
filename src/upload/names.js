import { cleanItemName } from "../lib/itemName.js";
import { PROBLEM_CODES } from "./codes.js";
import { MAX_NAME_LENGTH } from "./format.js";

export const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// Our own export writes ' in front of a name that starts with = + - or @ (src/export/safeText.js).
const EXPORT_QUOTE = /^'(?=\s*[=+\-@])/;

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)";
// What Excel makes of a name such as 1/2, 3-1 or a long number. The typed text is gone from the file.
const CHANGED_BY_EXCEL = [
  new RegExp(`^\\d{1,2}-${MONTH}(?:-(?:\\d{2}|\\d{4}))?$`, "i"),
  new RegExp(`^${MONTH}-(?:\\d{2}|\\d{4})$`, "i"),
  /^\d{1,2}([/.-])\d{1,2}\1\d{4}$/,
  /^\d(?:[.,]\d+)?E\+\d+$/i
];

// The name as it will be saved, by the rules of the item form, and what is wrong with it (or null).
export function readName(cell) {
  const name = cleanItemName(oneLine(oneLine(cell).replace(EXPORT_QUOTE, "")));
  if (!name) return { name, problem: { code: PROBLEM_CODES.nameMissing, field: "name" } };
  if (name.length > MAX_NAME_LENGTH) {
    return { name, problem: { code: PROBLEM_CODES.nameTooLong, field: "name", value: name, length: name.length, max: MAX_NAME_LENGTH } };
  }
  if (CHANGED_BY_EXCEL.some((pattern) => pattern.test(name))) {
    return { name, problem: { code: PROBLEM_CODES.nameChangedByExcel, field: "name", value: name } };
  }
  return { name, problem: null };
}

// The one compare key for names: capitals, outer and repeated spaces, accents, and the two ways to
// store an accent do not matter. Letters such as ɛ and ɔ stay letters of their own.
export function nameKey(name) {
  return oneLine(String(name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC"));
}

// Nearly the same name. Numbers and short words must be equal, because they tell items apart: 500ml and
// 350ml, Shirt M and Shirt L, Red and Rod.
const squash = (key) => key.replace(/[^\p{L}\p{N}]+/gu, "");
const numbersOf = (key) => (key.match(/\d+/g) ?? []).join(" ");
const shortWordsOf = (key) => key.split(/[^\p{L}\p{N}]+/u).filter((word) => word && (word.length <= 3 || /\d/.test(word))).sort().join(" ");

const allowedDistance = (length) => (length >= 8 ? 2 : length >= 5 ? 1 : 0);

// Letters added, left out, changed, or two neighbours swapped; stops counting above `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, before[j - 2] + 1);
      current.push(value);
    }
    if (Math.min(...current) > max) return max + 1;
    before = previous;
    previous = current;
  }
  return previous[b.length];
}

// A finder over the shop's names: find(name) is the one entry that is clearly closest, or null (also when
// two are equally close). `entries` are { key, ... }; an equal key is not "close", it is the same name.
export function closestNameFinder(entries) {
  const known = entries.map((entry) => ({
    entry, squashed: squash(entry.key), numbers: numbersOf(entry.key), shortWords: shortWordsOf(entry.key)
  }));
  return (name) => {
    const key = nameKey(name);
    const squashed = squash(key);
    if (!squashed) return null;
    const numbers = numbersOf(key);
    const shortWords = shortWordsOf(key);
    let best = null;
    let bestDistance = Infinity;
    let tied = false;
    for (const other of known) {
      if (other.numbers !== numbers || other.entry.key === key) continue;
      let far = 0;
      if (other.squashed !== squashed) {
        const allowed = allowedDistance(Math.min(squashed.length, other.squashed.length));
        if (!allowed || other.shortWords !== shortWords) continue;
        far = distance(squashed, other.squashed, allowed);
        if (far > allowed) continue;
      }
      if (far < bestDistance) [best, bestDistance, tied] = [other.entry, far, false];
      else if (far === bestDistance) tied = true;
    }
    return tied ? null : best;
  };
}
