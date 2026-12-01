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
  readOnly: "a read-only display nobody types into"
});
