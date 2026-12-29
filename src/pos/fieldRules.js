// rules_global.field_placeholders: the one list of where a raw <input>, <textarea> or <select> may be
// written (tests/fieldComponentsScan.test.js reads it). Anywhere else a field is a shared component
// (src/pos/fields.jsx) with its placeholder from fieldPlaceholder.

// The shared field component files.
export const SHARED_FIELD_FILES = Object.freeze([
  "src/pos/fields.jsx",
  "src/pos/AmountTextInput.jsx",
  "src/pos/DateField.jsx",
  "src/pos/RecoveryCodeField.jsx",
  "src/pos/PinField.jsx"
]);

// Placeholder exceptions (rules_global.field_placeholders, decided 1 Dec 2026): a field of `type` that
// shows `textKey` (an i18n key) instead of its type's "For example: …" text, only where a screen asks
// for it by name (fieldPlaceholder(type, { exception })). settingsShopName: the Shop name field in
// Settings 47 while no name was saved shows the default "My shop" (the rule on 47 wins).
export const PLACEHOLDER_EXCEPTIONS = Object.freeze({
  settingsShopName: Object.freeze({ type: "shopName", textKey: "app.defaultShopName", rule: "Settings 47: while no name was saved, the default shop name" }),
  addShopName: Object.freeze({ type: "shopName", textKey: "shops.namePlaceholder", rule: "Add a shop 86: the example names a second shop by its town" }),
  // amount true: the placeholder is an amount the screen gives (in pesewas), shown like any amount.
  currentPrice: Object.freeze({ type: "money", amount: true, rule: "Stock arrived 80, New selling price: the placeholder is the item’s current selling price (rules_global.cost_price_check)" }),
  levelPrice: Object.freeze({ type: "money", amount: true, rule: "Edit item 40 and New item 41, Other prices: an empty level field shows the item’s base price as typed (owner, 28 Dec 2026)" }),
  // textKey null: no placeholder at all.
  shopAddress: Object.freeze({ type: "freeText", textKey: null, rule: "Settings 47: Shop address (rules_global.receipt_identity) has no example text; the helper “Shown on your receipts and invoices.” is under it" }),
  stockCount: Object.freeze({ type: "quantity", textKey: null, rule: "Count stock 81: an empty box means not counted, so no example number; the unit is shown in the box" }),
  priceLevelName: Object.freeze({ type: "freeText", textKey: null, rule: "Price levels: the level’s Name has no approved example text" }),
  lowStockWarning: Object.freeze({ type: "quantity", textKey: "placeholder.lowStock", rule: "Edit item 40 and New item 41, the low stock warning: a bare 1 reads like a saved value (rules_global.small_fixes_221)" }),
  countNow: Object.freeze({ type: "quantity", textKey: "placeholder.countNow", rule: "Edit item 40 and New item 41, How many I have now: a bare 1 reads like a saved count (rules_global.small_fixes_221)" })
});

// Not placeholders (the rule's list), each written as the element's FIRST attribute:
// <input data-field-exempt="checkbox" ...>.
export const FIELD_EXEMPTIONS = Object.freeze({
  pin: "PIN boxes (masked boxes, PinField)",
  checkbox: "a checkbox",
  switch: "a switch",
  radio: "a radio choice",
  chip: "a chip choice",
  keypad: "the numeric keypad display",
  file: "a hidden file picker (Backup restore)",
  arrivedOn: "Stock arrived 80, Arrived on: a date box that is never empty (clampDay turns an empty or invalid day into today), so DateField’s empty-date look has nothing to show and its wrapper would change the row",
  readOnly: "a read-only display nobody types into"
});
