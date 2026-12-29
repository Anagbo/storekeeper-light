import { getCountry } from "../lib/countries.js";
import { QUANTITY_SCALE } from "../lib/quantity.js";
import { DEFAULT_UNIT, unitAllowsFraction } from "../lib/units.js";
import { PROBLEM_CODES } from "./codes.js";
import { MAX_MONEY_PESEWAS, MAX_QUANTITY_WHOLE_DIGITS } from "./format.js";

// Numbers from the text of a cell, digit by digit and never through a floating-point number. What a
// comma or a dot means follows from the separator of the file: Excel with commas between the cells
// writes 1,250.50, Excel with semicolons writes 1.250,50. A tab file says nothing about it.
const SIGNS = Object.freeze({
  ",": Object.freeze({ thousands: ",", decimal: "." }),
  ";": Object.freeze({ thousands: ".", decimal: "," }),
  "\t": Object.freeze({ thousands: null, decimal: null })
});

const MONEY_DECIMALS = 2;
const QUANTITY_DECIMALS = 3;

const problem = (code) => ({ problem: code });

// "1,250,000": one to three digits without a leading zero, then groups of exactly three.
const isGrouped = (groups) => /^[1-9]\d{0,2}$/.test(groups[0]) && groups.slice(1).every((group) => /^\d{3}$/.test(group));

// { whole, fraction } as digits, or { problem }. `threeDecimals`: a kg or litre quantity.
export function splitNumber(text, separator, threeDecimals = false) {
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return problem(PROBLEM_CODES.unclear);
  const last = Math.max(text.lastIndexOf(","), text.lastIndexOf("."));
  if (last === -1) return { whole: text, fraction: "" };
  const sign = text[last];
  const other = sign === "," ? "." : ",";
  const fraction = text.slice(last + 1);
  const groups = text.slice(0, last).split(other);

  if (groups.length > 1) {
    // Both signs: the last one is the decimal sign, and it is there once.
    if (!isGrouped(groups) || !fraction) return problem(PROBLEM_CODES.unclear);
    return { whole: groups.join(""), fraction };
  }

  const parts = text.split(sign);
  const { thousands, decimal } = SIGNS[separator];
  if (parts.length > 2) {
    // The same sign twice or more can only be thousands.
    if (sign === decimal || !isGrouped(parts)) return problem(PROBLEM_CODES.unclear);
    return { whole: parts.join(""), fraction: "" };
  }
  if (!fraction) return problem(PROBLEM_CODES.unclear);
  if (fraction.length === 3) {
    // 1,250 kg can be 1.25 kg from a scale or 1,250 kg: only the file's own decimal sign is clear.
    if (threeDecimals) return sign === decimal ? { whole: parts[0], fraction } : problem(PROBLEM_CODES.unclear);
    if (sign === thousands && isGrouped(parts)) return { whole: parts.join(""), fraction: "" };
    return problem(PROBLEM_CODES.unclear);
  }
  return { whole: parts[0], fraction };
}

// The minus is looked for before and after the currency: -GH₵5, GH₵-5, 5-, (5).
const isNegative = (text) => /^[-\u2212]|[-\u2212]$|^\(.*\)$/.test(text) && /\d/.test(text);

// Windows-1252 has no cedi or naira sign: Excel writes a ? for it, so GH₵ arrives as "GH?".
const asExcelWrites = (symbol) => symbol.replace(/[^\u0000-\u00ff]/g, "?");

// The ways this country's money is written around an amount, longest first.
export function currencyMarks(countryCode) {
  const { currency, currencySymbol, currencyScreenSymbol } = getCountry(countryCode);
  const inFront = [currency, currencySymbol, currencyScreenSymbol, asExcelWrites(currencySymbol), asExcelWrites(currencyScreenSymbol)];
  const byLength = (marks) => [...new Set(marks.map((mark) => mark.toLowerCase()))].sort((a, b) => b.length - a.length);
  return { inFront: byLength(inFront), behind: byLength([currency, currencySymbol, currencyScreenSymbol]) };
}

function withoutCurrency(text, marks) {
  const lower = text.toLowerCase();
  const front = marks.inFront.find((mark) => lower.startsWith(mark));
  if (front) return text.slice(front.length).trim();
  const behind = marks.behind.find((mark) => lower.endsWith(mark));
  return behind ? text.slice(0, -behind.length).trim() : text;
}

// Whole pesewas; null for an empty cell; else { problem }. Returns { value } or { problem }.
export function readMoney(cell, separator, marks) {
  const text = String(cell ?? "").trim();
  if (!text) return { value: null };
  if (isNegative(text)) return problem(PROBLEM_CODES.negative);
  const amount = withoutCurrency(text, marks);
  if (isNegative(amount)) return problem(PROBLEM_CODES.negative);
  const number = splitNumber(amount, separator);
  if (number.problem) return number;
  if (number.fraction.length > MONEY_DECIMALS) return problem(PROBLEM_CODES.tooManyDecimals);
  const pesewas = BigInt(number.whole + number.fraction.padEnd(MONEY_DECIMALS, "0"));
  if (pesewas > MAX_MONEY_PESEWAS) return problem(PROBLEM_CODES.tooHigh);
  return { value: Number(pesewas) };
}

// Whole thousandths (quantityMilli) of `unit`; null for an empty cell. Decimals only for kg and litre, but
// 5.00 pieces is 5: Excel writes it so in a column with two decimals.
export function readQuantity(cell, separator, unit) {
  const text = String(cell ?? "").trim();
  if (!text) return { value: null };
  if (isNegative(text)) return problem(PROBLEM_CODES.negative);
  const fractionAllowed = unitAllowsFraction(unit);
  const number = splitNumber(text, separator, fractionAllowed);
  if (number.problem) return number;
  const fraction = fractionAllowed ? number.fraction : number.fraction.replace(/^0+$/, "");
  if (fraction && !fractionAllowed) return problem(PROBLEM_CODES.noDecimals);
  if (fraction.length > QUANTITY_DECIMALS) return problem(PROBLEM_CODES.tooManyDecimals);
  const whole = number.whole.replace(/^0+(?=\d)/, "") || "0";
  if (whole.length > MAX_QUANTITY_WHOLE_DIGITS) return problem(PROBLEM_CODES.tooHigh);
  const digits = String(QUANTITY_SCALE).length - 1;
  return { value: Number(BigInt(whole + fraction.padEnd(digits, "0"))) };
}

// A quantity whose unit is not known (yet): it has a problem only when it has one in every unit.
export function readQuantityOfAnyUnit(cell, separator) {
  const weighed = readQuantity(cell, separator, "kg");
  if (!weighed.problem) return weighed;
  const counted = readQuantity(cell, separator, DEFAULT_UNIT);
  return counted.problem ? weighed : counted;
}
