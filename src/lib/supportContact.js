// Not sent (79): "Send this list to support" goes to the number in VITE_SUPPORT_WHATSAPP (README env
// table). The value may be written 0598368442, +233598368442 or 233598368442: spaces and a leading plus
// are stripped, and a leading 0 becomes the shop country's calling code. The result is checked with the
// one phone rule (src/lib/phoneNumber.js) and given to openWhatsApp in the international form; an empty
// or unusable value hides the button.
import { currentShopCountry } from "../db/shopState.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "./countries.js";
import { toInternationalPhone } from "./phoneNumber.js";

export function supportWhatsAppNumber(value = import.meta.env?.VITE_SUPPORT_WHATSAPP, country = currentShopCountry()) {
  const digits = String(value ?? "").replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return "";
  const callingCode = (COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY]).callingCode;
  const international = digits.startsWith("0") ? `+${callingCode}${digits.slice(1)}` : `+${digits}`;
  return toInternationalPhone(international, country) ?? "";
}
