// Phone search rule (rules_global.phone_search): a Ghana number typed as 024 123 4567, 24 123 4567,
// +233 24 123 4567, 233 24 123 4567 or 00233 24 123 4567 finds the same person, whatever form the
// number was stored in. 1G-2: the calling code is the open shop's country (src/lib/countries.js), so
// in a Nigeria shop 0803 123 4567 and +234 803 123 4567 find the same person. Never changes stored data.
import { currentShopCountry } from "../db/shopState.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "./countries.js";

function callingCodeOf(country) {
  return (COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY]).callingCode;
}

// Digits only, then a leading 00{code} or {code} removed, then one leading 0 removed: 241234567.
export function nationalNumber(value, country = currentShopCountry()) {
  const code = callingCodeOf(country);
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith(`00${code}`)) digits = digits.slice(code.length + 2);
  else if (digits.startsWith(code)) digits = digits.slice(code.length);
  if (digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

// Case and spaces do not matter in a name search.
export function squashSearchText(value) {
  return String(value ?? "").toLowerCase().replace(/\s+/g, "");
}

const HAS_LETTER = /\p{L}/u;

// A search with letters is a name search. Without letters it is a phone search, and when nothing
// is left after cleaning ("0", "+", "233", "00233", spaces) it is no search at all: nobody is hidden.
export function hasSearchText(query, country = currentShopCountry()) {
  const text = String(query ?? "");
  if (HAS_LETTER.test(text)) return squashSearchText(text) !== "";
  return nationalNumber(text, country) !== "";
}

// True when the person (name, phone) matches the typed text. No search matches everyone.
export function matchesSearch(query, name, phone, country = currentShopCountry()) {
  const text = String(query ?? "");
  if (!hasSearchText(text, country)) return true;
  const wanted = squashSearchText(text);
  if (squashSearchText(name).includes(wanted)) return true;
  if (HAS_LETTER.test(text)) return squashSearchText(phone).includes(wanted);
  const national = nationalNumber(text, country);
  return nationalNumber(phone, country).includes(national) || squashSearchText(phone).includes(wanted);
}
