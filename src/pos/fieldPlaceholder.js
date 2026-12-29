// rules_global.field_placeholders (decided 1 Dec 2026): the ONE place a field's placeholder comes from.
// Every field a person types into is a shared field component (src/pos/fields.js lists them) that
// takes its placeholder from fieldPlaceholder(type, options); no screen writes one by hand. Plain
// wording "For example: …" everywhere; the texts are i18n keys (placeholder.*), the phone example and
// the money exponent come from the shop country (src/lib/countries.js, through the money formatter).
import { COUNTRIES, DEFAULT_COUNTRY, shopCountryFields } from "../lib/countries.js";
import { formatMoneyAmount } from "../lib/formatGhs.js";
import { currentShopCountry } from "../db/shopState.js";
import { posText as t } from "./startTexts.js";
import { PLACEHOLDER_EXCEPTIONS } from "./fieldRules.js";

export const FIELD_TYPES = Object.freeze([
  "personName", "supplierName", "shopName", "itemName", "money", "phone", "phonePrefixed",
  "recoveryCode", "search", "peopleSearch", "note", "date", "quantity", "freeText"
]);

// search: what is searched ("Find {thing}"). A search that finds people by name or phone is the
// peopleSearch type ("Find name or phone"), not a search thing.
export const SEARCH_THINGS = Object.freeze(["item", "supplier", "starterItem", "business"]);
// freeText: the short plain hint of each free text field.
export const FREE_TEXT_HINTS = Object.freeze(["creditReason", "whatFor", "ghanaCard", "code"]);

function countryOf(country) {
  return COUNTRIES[country] ?? COUNTRIES[currentShopCountry()] ?? COUNTRIES[DEFAULT_COUNTRY];
}

// type: one of FIELD_TYPES. options: country (default the open shop's), thing (search), hint
// (freeText), exception (a name in PLACEHOLDER_EXCEPTIONS, src/pos/fieldRules.js, for that type). An
// unknown type, thing, hint or exception is a programming error.
export function fieldPlaceholder(type, { country, thing, hint, exception, amount } = {}) {
  if (exception !== undefined) {
    const rule = PLACEHOLDER_EXCEPTIONS[exception];
    if (!rule || rule.type !== type) throw new TypeError(`No placeholder exception ${String(exception)} for a ${String(type)} field.`);
    if (rule.amount) return formatMoneyAmount(Number.isSafeInteger(amount) ? amount : 0);
    return rule.textKey === null ? "" : t(rule.textKey);
  }
  const entry = countryOf(country);
  switch (type) {
    case "personName": return t("placeholder.personName");
    case "supplierName": return t("placeholder.supplierName");
    case "shopName": return t("placeholder.shopName");
    case "itemName": return t("placeholder.itemName");
    // The open shop's exponent (its record) unless a country is asked for.
    case "money": return country ? formatMoneyAmount(0, shopCountryFields(entry.code)) : formatMoneyAmount(0);
    case "phone": return t("placeholder.phone", { example: entry.phone.example });
    case "phonePrefixed": return t("placeholder.phoneNational", { example: entry.phone.nationalExample });
    case "recoveryCode": return t("placeholder.recoveryCode");
    case "search":
      if (!SEARCH_THINGS.includes(thing)) throw new TypeError(`A search field needs one of ${SEARCH_THINGS.join(", ")}: ${String(thing)}.`);
      return t("placeholder.search", { thing: t(`placeholder.thing.${thing}`) });
    case "peopleSearch": return t("placeholder.peopleSearch");
    case "note": return t("placeholder.note");
    case "date": return t("form.chooseDate");
    case "quantity": return t("placeholder.quantity");
    case "freeText":
      if (!FREE_TEXT_HINTS.includes(hint)) throw new TypeError(`A free text field needs one of ${FREE_TEXT_HINTS.join(", ")}: ${String(hint)}.`);
      return t(`placeholder.freeText.${hint}`);
    default:
      throw new TypeError(`Unknown field type: ${String(type)}.`);
  }
}
