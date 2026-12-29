// The one phone number rule for every phone field (supplier, new person, contact editor, Call link).
// It is the WhatsApp check (normalizeWhatsAppPhone), so a number a form accepts is one WhatsApp and
// phone search can use. 1G-2: the rule is the country's (src/lib/countries.js: calling code, national
// lengths, mobile prefixes); `country` defaults to the open shop's. Ghana: 0 + 9 digits, 9 digits, or
// +233 / 233 / 00233 + 9 digits, a Ghana mobile prefix (2x or 5x) after 233, spaces, dashes and
// brackets ignored. Empty is valid: the fields are optional. Forms keep what was typed; each place
// stores the form it stored before.
import { currentShopCountry } from "../db/shopState.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "./countries.js";
import { normalizeWhatsAppPhone } from "../utils/whatsapp.js";

export const INVALID_PHONE_MESSAGE = "Enter a valid mobile number, like 024 123 4567";

// The local example for the country's "Enter a valid mobile number, like …" line.
export function phoneExample(country = currentShopCountry()) {
  return (COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY]).phone.example;
}

export function isValidPhone(value, country = currentShopCountry()) {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  if (!value.trim()) return true;
  return normalizeWhatsAppPhone(value, country) !== null;
}

// The international form (+233…) of a number that passes the rule, else null. The sign-in endpoints
// take only this form; the shop's own records keep the local form typed.
export function toInternationalPhone(value, country = currentShopCountry()) {
  if (typeof value !== "string" || !value.trim()) return null;
  return normalizeWhatsAppPhone(value, country);
}

// A number for reading on screen, in the country's local form grouped like its example
// ("+233244123456" → "024 412 3456"; Nigeria "0803 123 4567"). The groups come from the country's
// phone.example (src/lib/countries.js), never typed here. A number that fails the rule is shown as
// it was saved.
export function formatPhoneForDisplay(value, country = currentShopCountry()) {
  const international = toInternationalPhone(value, country);
  if (!international) return typeof value === "string" ? value.trim() : "";
  const rule = COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY];
  const local = `0${international.slice(1 + rule.callingCode.length)}`;
  const groups = rule.phone.example.split(" ").map((part) => part.length);
  if (groups.reduce((sum, length) => sum + length, 0) !== local.length) return local;
  let start = 0;
  return groups.map((length) => local.slice(start, (start += length))).join(" ");
}

// A saved number as a form field shows it (rules_global.small_fixes_221): the country's local form without
// the grouping ("+233241234567" → "0241234567"). A number that fails the rule is shown as it was saved.
export function phoneForField(value, country = currentShopCountry()) {
  const shown = formatPhoneForDisplay(value, country);
  return isValidPhone(value, country) ? shown.replace(/ /g, "") : shown;
}

// A saved number that passes the rule (not empty, not a bad old number).
export function hasUsablePhone(value, country = currentShopCountry()) {
  return typeof value === "string" && Boolean(value.trim()) && isValidPhone(value, country);
}

// What a person types or pastes into a field that shows the country prefix ("GH +233"), as the national
// digits without the trunk 0: "024 123 4567", "0241234567", "024-123-4567", "+233 24 123 4567",
// "233241234567" and "(024) 123 4567" all give 241234567. A complete number goes through the one rule
// (toInternationalPhone); while typing, the digits are kept without a leading trunk 0, a "+233" or
// "00233" is dropped, and a bare calling code is dropped once the digits are longer than a national
// number. Letters and punctuation are ignored; at most the country's longest national length is kept.
export function nationalPhoneDigits(value, country = currentShopCountry()) {
  const entry = COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY];
  const text = String(value ?? "");
  const international = toInternationalPhone(text, entry.code);
  if (international) return international.slice(1 + entry.callingCode.length);
  let digits = text.replace(/\D/g, "");
  const longest = Math.max(...entry.phone.nationalLengths);
  const code = entry.callingCode;
  if (digits.startsWith(`00${code}`)) digits = digits.slice(2 + code.length);
  else if (text.trim().startsWith("+") && digits.startsWith(code)) digits = digits.slice(code.length);
  else if (digits.length > longest && digits.startsWith(code)) digits = digits.slice(code.length);
  return digits.replace(/^0+/, "").slice(0, longest);
}
