// The one money formatter. formatMoney(minorUnits, shop, { display }) writes an amount in the shop's
// currency; formatGhs(pesewas, { display }) keeps its name and formats with the open shop.
// display "screen" (the default, every screen): the short symbol, "₵268.20".
// display "shared" (text that leaves the app: WhatsApp messages, receipts, copied text, exports): the
// full symbol, "GH₵268.20". It imports only Dexie-free data (countries.js, shopState.js),
// so the server (api/) can use it without pulling in the client database.
// src/lib/money.js re-exports these.
//
// The string is built here by hand, never with Intl: Intl.NumberFormat("en-GH", { currency: "GHS" })
// gives "GH₵5.00" only where the browser's ICU data has the en-GH locale. Chrome on Android
// ships trimmed locale data, falls back to "en" and shows "GHS 5.00" (found on a real phone,
// 14 Nov 2026). So the symbol, the comma every three digits and the decimals are written out.
import { CURRENCY_SCREEN_SYMBOLS, CURRENCY_SYMBOLS, shopCountryFields } from "./countries.js";
import { getShopState } from "../db/shopState.js";

export const MONEY_DISPLAY_SCREEN = "screen";
export const MONEY_DISPLAY_SHARED = "shared";
// The option for text that leaves the app: formatGhs(pesewas, SHARED_MONEY).
export const SHARED_MONEY = Object.freeze({ display: MONEY_DISPLAY_SHARED });

const GHANA = shopCountryFields("GH");

// The open shop's currency and exponent (a Ghana shop until one is open).
function currentMoneyShop() {
  const { currency, currencyExponent } = getShopState();
  return currency ? { currency, currencyExponent } : GHANA;
}

function exponentOf(shop) {
  const exponent = shop?.currencyExponent;
  return Number.isSafeInteger(exponent) && exponent >= 0 && exponent <= 4 ? exponent : 2;
}

function symbolOf(shop, display = MONEY_DISPLAY_SCREEN) {
  if (display !== MONEY_DISPLAY_SCREEN && display !== MONEY_DISPLAY_SHARED) throw new TypeError(`Unknown money display: ${String(display)}.`);
  const symbols = display === MONEY_DISPLAY_SHARED ? CURRENCY_SYMBOLS : CURRENCY_SCREEN_SYMBOLS;
  return symbols[shop?.currency] ?? `${shop?.currency ?? "GHS"} `;
}

// Whole minor units, sign apart, integer math only. A non-number, NaN or infinity is 0 (as
// Number(x) || 0 was for NaN); a fraction of a minor unit rounds half away from zero, as Intl did;
// anything that rounds to zero has no minus sign. fraction is "" when the exponent is 0.
function splitMinorUnits(minorUnits, exponent) {
  const value = Number(minorUnits);
  if (!Number.isFinite(value)) return { negative: false, whole: "0", fraction: exponent ? "0".repeat(exponent) : "" };
  const magnitude = Math.round(Math.abs(value));
  const base = 10 ** exponent;
  const major = Math.floor(magnitude / base);
  return {
    negative: value < 0 && magnitude > 0,
    whole: String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ","),
    fraction: exponent ? String(magnitude % base).padStart(exponent, "0") : ""
  };
}

function figure({ negative, whole, fraction }) {
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

// "₵1,234.50" (screen) or "GH₵1,234.50" (shared), "₦1,234.50"; "-₵5.00" for a negative amount.
export function formatMoney(minorUnits = 0, shop = currentMoneyShop(), { display = MONEY_DISPLAY_SCREEN } = {}) {
  const parts = splitMinorUnits(minorUnits, exponentOf(shop));
  return `${parts.negative ? "-" : ""}${symbolOf(shop, display)}${figure({ ...parts, negative: false })}`;
}

// The symbol alone ("₵", "₦"; "GH₵" when shared), for the money field that draws it beside the typed
// number (rules_global.money_fields): the same symbol formatMoney writes, never typed by hand.
export function formatMoneySymbol(shop = currentMoneyShop(), { display = MONEY_DISPLAY_SCREEN } = {}) {
  return symbolOf(shop, display);
}

// The figure without the symbol, for text that writes the symbol itself: "1,234.50".
export function formatMoneyAmount(minorUnits = 0, shop = currentMoneyShop()) {
  return figure(splitMinorUnits(minorUnits, exponentOf(shop)));
}

// Without the symbol and without trailing zeros in the decimals: "5", "5.5", "5.05", "1,234".
export function formatMoneyCompactAmount(minorUnits = 0, shop = currentMoneyShop()) {
  const parts = splitMinorUnits(minorUnits, exponentOf(shop));
  const fraction = /^0*$/.test(parts.fraction) ? "" : parts.fraction.replace(/0+$/, "");
  return figure({ ...parts, fraction });
}

// The names every screen uses; they format with the open shop. Pass SHARED_MONEY for text that leaves the app.
export function formatGhs(pesewas = 0, { display = MONEY_DISPLAY_SCREEN } = {}) {
  return formatMoney(pesewas, undefined, { display });
}

export function formatGhsAmount(pesewas = 0) {
  return formatMoneyAmount(pesewas);
}

export function formatGhsCompactAmount(pesewas = 0) {
  return formatMoneyCompactAmount(pesewas);
}
