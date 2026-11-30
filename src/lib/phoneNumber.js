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

// A saved number that passes the rule (not empty, not a bad old number).
export function hasUsablePhone(value, country = currentShopCountry()) {
  return typeof value === "string" && Boolean(value.trim()) && isValidPhone(value, country);
}
