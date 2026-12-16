import { fieldPlaceholder } from "./fieldPlaceholder.js";

// rules_global.field_placeholders: the shared field components. Every field a person types into is one
// of these (or AmountTextInput / MoneyField for money, DateField, RecoveryCodeField, PinField); a raw
// <input>, <textarea> or <select> anywhere else must be one of the exemptions in fieldRules.js. Each
// takes its placeholder from fieldPlaceholder(type) and declares its type (data-field-type, with the
// search thing or free text hint), so a test can check the placeholder matches the type. The look
// (className), ids, labels and handlers stay the screen's: these only add the type and placeholder.
// The example text is grey (#64748B, styles.css data-example-placeholder).

function typeProps(fieldType, { thing, hint, country, exception, amount } = {}) {
  return {
    "data-field-type": fieldType,
    "data-field-thing": thing,
    "data-field-hint": hint,
    "data-placeholder-exception": exception,
    "data-example-placeholder": "",
    placeholder: fieldPlaceholder(fieldType, { thing, hint, country, exception, amount })
  };
}

export const TEXT_FIELD_TYPES = Object.freeze(["personName", "supplierName", "shopName", "itemName", "freeText"]);

// A one-line text field: a name (person, supplier, shop, item) or a free text field with its hint.
// placeholderException: a name in PLACEHOLDER_EXCEPTIONS (fieldRules.js) where a screen's rule wins.
export function TextInput({ fieldType, hint, placeholderException, ...props }) {
  if (!TEXT_FIELD_TYPES.includes(fieldType)) throw new TypeError(`TextInput takes ${TEXT_FIELD_TYPES.join(", ")}: ${String(fieldType)}.`);
  return <input autoComplete="off" {...props} {...typeProps(fieldType, { hint, exception: placeholderException })} />;
}

// A phone number. prefixed: the field shows the country prefix ("GH +233") before it, so the example
// is the national number; otherwise "For example: 024 123 4567". Both from the shop country.
export function PhoneInput({ prefixed = false, country, ...props }) {
  return <input type="tel" inputMode="tel" autoComplete="off" {...props} {...typeProps(prefixed ? "phonePrefixed" : "phone", { country })} />;
}

// A search field: "Find {thing}" (item, supplier, starterItem, business).
export function SearchInput({ thing, ...props }) {
  return <input type="text" autoComplete="off" {...props} {...typeProps("search", { thing })} />;
}

// A search that finds people by name or phone number (17, 32): "Find name or phone".
export function PeopleSearchInput(props) {
  return <input type="text" autoComplete="off" {...props} {...typeProps("peopleSearch")} />;
}

// A note: "Add a note (optional)". multiline: a textarea.
export function NoteInput({ multiline = false, ...props }) {
  if (multiline) return <textarea {...props} {...typeProps("note")} />;
  return <input type="text" autoComplete="off" {...props} {...typeProps("note")} />;
}

// A quantity typed in a field: "1". placeholderException: as on TextInput.
export function QuantityInput({ placeholderException, ...props }) {
  return <input type="text" inputMode="numeric" autoComplete="off" {...props} {...typeProps("quantity", { exception: placeholderException })} />;
}

// For the other shared field files (money, date, recovery code): the same type props.
export { typeProps as fieldTypeProps };
