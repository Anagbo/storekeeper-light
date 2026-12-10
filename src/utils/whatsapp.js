import { displayName } from "../lib/displayName.js";
import { getCountry } from "../lib/countries.js";
import { formatGhs, SHARED_MONEY } from "../lib/formatGhs.js";
import { currentShopCountry } from "../db/shopState.js";

// The phone rule of one country (1G-2, src/lib/countries.js): "+{calling code}…" in international form,
// or the national number, typed with or without the trunk 0. The national number has one of the
// country's lengths and starts with a mobile prefix. `country` defaults to the open shop's (Ghana:
// 0 + 9 digits, 9 digits, or +233 / 233 / 00233 + 9 digits, 2x or 5x after 233). Unknown country: null.
export function normalizeWhatsAppPhone(customerPhone, country = currentShopCountry()) {
  if (typeof customerPhone !== "string" || !customerPhone.trim()) return null;
  let entry;
  try {
    entry = getCountry(country);
  } catch {
    return null;
  }
  const { callingCode } = entry;
  const { nationalLengths, mobilePrefixes } = entry.phone;
  const isNationalLength = (length) => nationalLengths.includes(length);

  const input = customerPhone.trim();
  if (!/^[+0-9\s().-]+$/.test(input)) return null;
  if (input.indexOf("+") > 0 || (input.match(/\+/g) ?? []).length > 1) return null;
  if (/[()]/.test(input.replace(/\(\s*\d+\s*\)/g, ""))) return null;

  let digits = input.replace(/\D/g, "");
  if (input.startsWith("+")) {
    if (!digits.startsWith(callingCode)) return null;
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
    if (!digits.startsWith(callingCode)) return null;
  } else if (digits.startsWith("0") && isNationalLength(digits.length - 1)) {
    digits = `${callingCode}${digits.slice(1)}`;
  } else if (isNationalLength(digits.length)) {
    digits = `${callingCode}${digits}`;
  } else if (digits.startsWith(callingCode) && isNationalLength(digits.length - callingCode.length)) {
    // Already in international digits-only format.
  } else {
    return null;
  }

  const national = digits.slice(callingCode.length);
  if (!/^[0-9]+$/.test(national) || !isNationalLength(national.length)) return null;
  if (!mobilePrefixes.some((prefix) => national.startsWith(prefix))) return null;
  return `+${digits}`;
}

// The amount is whole pesewas, written through the one formatter in the shared form ("GH₵12.00"). A cedi or
// fractional value is refused, so a caller that still passes cedis fails loudly instead of
// sending a wrong amount.
// The reminder text itself, also used without a phone (29/43: the share sheet, the owner picks the chat).
export function buildWhatsAppReminderText(customerName, debtAmountPesewas, shopName = "StoreKeeper Light") {
  if (!Number.isSafeInteger(debtAmountPesewas) || debtAmountPesewas <= 0) return null;
  // The customer's name with a capital first letter, as on screen; the stored name is not changed.
  const name = typeof customerName === "string" ? displayName(customerName) : "";
  const shop = typeof shopName === "string" ? shopName.trim() : "";
  if (!name || !shop) return null;
  return `Hello *${name}*, this is a gentle reminder from *${shop}* regarding your outstanding balance of *${formatGhs(debtAmountPesewas, SHARED_MONEY)}*. Kindly arrange payment at your earliest convenience. Thank you!`;
}
// Opening WhatsApp with this text: src/lib/openWhatsApp.js (rules_global.whatsapp_links), the only
// place that builds a WhatsApp link.
