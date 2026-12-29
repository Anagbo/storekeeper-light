import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { formatMoneySymbol } from "../lib/formatGhs.js";
import { getShopState } from "../db/shopState.js";
import AmountTextInput from "./AmountTextInput.jsx";
import { fieldPlaceholder } from "./fieldPlaceholder.js";
import { posText as t } from "./startTexts.js";

// rules_global.money_fields (decided 1 Dec 2026, mock currency-field-mock.png "Proposed"): every field
// that takes an amount of money. The shop's currency symbol sits inside the field directly in front of
// the number, both right-aligned; the symbol is slate and the same size and weight as the number. Empty,
// the symbol and the placeholder (0.00 in the shop's exponent) are both placeholder grey. The symbol
// comes from the shop currency through the money formatter (formatMoneySymbol), never typed by hand, so
// another country needs no change here. The accessible name is the label plus the currency name
// ("Price, Ghana cedis"). Typing is the shared AmountTextInput (amount_entry).
//
// boxClassName: the field box (border, height, padding: each screen keeps its own size); textClassName:
// the number's size and weight, given to the symbol too. Other props go to the input.
export default function MoneyField({ label, boxClassName = "", textClassName = "", value, ...inputProps }) {
  const shop = getShopState();
  const country = COUNTRIES[shop.country] ?? COUNTRIES[DEFAULT_COUNTRY];
  const symbol = formatMoneySymbol(shop.currency ? shop : undefined);
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  const empty = text === "";
  // The input is as wide as its text, so the number sits right next to the symbol: field-sizing:
  // content where the browser has it (styles.css), else digits at 1ch and "." or "," at about 0.4ch.
  const shown = empty ? fieldPlaceholder("money", { exception: inputProps.placeholderException, amount: inputProps.placeholderAmount }) : text;
  const chars = Math.max([...shown].reduce((sum, char) => sum + (/[.,]/.test(char) ? 0.4 : 1), 0), 1);
  return (
    // "₵0.00" as in every shown amount; a currency written as letters keeps its space ("XYZ 0.00").
    <span data-money-field="" className={`flex min-w-0 items-center justify-end ${/[A-Za-z]$/.test(symbol) ? "gap-1" : ""} ${boxClassName}`}>
      <span aria-hidden="true" data-money-symbol="" className={`shrink-0 ${textClassName} ${empty ? "text-[#64748B]" : "text-[#475569]"}`}>{symbol}</span>
      <AmountTextInput
        {...inputProps}
        value={text}
        aria-label={t("money.fieldName", { label, currency: country.currencyName })}
        style={{ width: `${chars + 0.2}ch` }}
        className={`min-w-0 max-w-full bg-transparent outline-none ${textClassName}`}
      />
    </span>
  );
}
