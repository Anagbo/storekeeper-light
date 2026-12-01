// rules_global.money_fields: where a currency symbol or code may still be written by hand in src (the
// scan in tests/moneyFields.test.js fails anywhere else). Field labels, placeholders and field
// components are never on this list: the symbol comes from the formatter through MoneyField.
// Comments are skipped by the scan.
export const CURRENCY_ALLOW_FILES = Object.freeze({
  "src/lib/countries.js": "the currency data itself",
  "src/lib/formatGhs.js": "the money formatter",
  "src/pos/amountKeypad.js": "typed or pasted text is cleaned of GH₵, GHS and ₵ before it is read",
  "src/pos/TransactionTable.jsx": "finds a formatted amount inside a row's text",
  "src/pos/DebtCollection.jsx": "SheetAmount on the collect sheet writes GH₵ before a formatted amount (a display, not a field); listed for the owner",
  "src/pos/wiring.json": "the contract text"
});

// i18n strings (src/pos/i18n.js) that may hold a symbol: none of them is a field label or placeholder.
export const CURRENCY_ALLOW_I18N_KEYS = Object.freeze({
  "amounts.hiddenText": "a hidden amount (GH₵ ••••), not a field; listed for the owner"
});
