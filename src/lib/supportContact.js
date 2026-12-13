// The support WhatsApp number (VITE_SUPPORT_WHATSAPP, README env table) is NOT limited to Ghana (decided
// 13 Dec 2026): any international number is valid with or without "+", spaces, dashes or brackets, for
// example +39 or +233. Only the digits are kept, country code first, as +digits. It counts as not set (the
// support buttons and links are hidden) when it is empty, has other characters, starts with 0 (a national
// number has no country code) or has fewer than 8 or more than 15 digits. No shop-country check and no
// +233 default. The link opens through openWhatsApp with anyCountry.
export function supportWhatsAppNumber(value = import.meta.env?.VITE_SUPPORT_WHATSAPP) {
  const digits = String(value ?? "").replace(/[\s()-]/g, "").replace(/^\+/, "");
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : "";
}
