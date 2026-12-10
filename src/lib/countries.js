// Data model 1G-2 (backend-and-sync-design.md section 11): the countries a shop can be in, as data.
// A shop has `country` (ISO 3166 alpha-2), `currency` (ISO 4217) and `currencyExponent` (minor-unit
// digits); a shop never changes currency. Phone rules come from here too (src/utils/whatsapp.js).
// No imports, so the server can use it. Ghana is the pilot; Nigeria is ready but not shown anywhere.
//
// phone.nationalLengths: digits after the calling code (and after the trunk 0 when typed locally).
// phone.mobilePrefixes: the national number starts with one of these (a mobile number).
// currencyName: the currency's name, read after a money field's label ("Price, Ghana cedis").
// phone.example: a local example for the "Enter a valid mobile number" line.
// phone.nationalExample: the same number without the trunk 0, the placeholder of a field that shows
// the country prefix ("GH +233").
// currencySymbol: the full symbol for text that leaves the app (WhatsApp, receipts, copied text), "GH₵".
// currencyScreenSymbol: the short symbol on screen, "₵" (no country letters on screen; screen readers
// still hear currencyName in the field labels).
export const COUNTRIES = Object.freeze({
  GH: Object.freeze({
    code: "GH",
    name: "Ghana",
    callingCode: "233",
    currency: "GHS",
    currencyName: "Ghana cedis",
    currencySymbol: "GH₵",
    currencyScreenSymbol: "₵",
    currencyExponent: 2,
    phone: Object.freeze({ nationalLengths: Object.freeze([9]), mobilePrefixes: Object.freeze(["2", "5"]), example: "024 123 4567", nationalExample: "24 123 4567" })
  }),
  NG: Object.freeze({
    code: "NG",
    name: "Nigeria",
    callingCode: "234",
    currency: "NGN",
    currencyName: "Nigerian naira",
    currencySymbol: "₦",
    currencyScreenSymbol: "₦",
    currencyExponent: 2,
    phone: Object.freeze({ nationalLengths: Object.freeze([10]), mobilePrefixes: Object.freeze(["70", "80", "81", "90", "91"]), example: "0803 123 4567", nationalExample: "803 123 4567" })
  })
});

// The symbol written before an amount, by currency (never Intl, see src/lib/formatGhs.js): the full
// form for shared text and the short form for the screen.
const bySymbol = (field) => Object.freeze(Object.fromEntries(Object.values(COUNTRIES).map((country) => [country.currency, country[field]])));
export const CURRENCY_SYMBOLS = bySymbol("currencySymbol");
export const CURRENCY_SCREEN_SYMBOLS = bySymbol("currencyScreenSymbol");

export const DEFAULT_COUNTRY = "GH";

export function isSupportedCountry(code) {
  return typeof code === "string" && Object.hasOwn(COUNTRIES, code);
}

// The country's entry; an unknown country is refused.
export function getCountry(code) {
  if (!isSupportedCountry(code)) throw new TypeError(`This country is not supported: ${String(code)}.`);
  return COUNTRIES[code];
}

// The money fields a new shop in `code` gets: { country, currency, currencyExponent }.
export function shopCountryFields(code = DEFAULT_COUNTRY) {
  const country = getCountry(code);
  return { country: country.code, currency: country.currency, currencyExponent: country.currencyExponent };
}

// True when the three fields are one supported country with its own currency and exponent.
export function isShopCountryFields({ country, currency, currencyExponent } = {}) {
  if (!isSupportedCountry(country)) return false;
  const entry = COUNTRIES[country];
  return currency === entry.currency && currencyExponent === entry.currencyExponent;
}

// A shop record from before 1G-2 has no country fields: it is a Ghana shop.
export function withShopCountryDefaults(record) {
  if (!record || typeof record !== "object") return record;
  if (record.country === undefined && record.currency === undefined && record.currencyExponent === undefined) {
    return { ...record, ...shopCountryFields(DEFAULT_COUNTRY) };
  }
  return record;
}
