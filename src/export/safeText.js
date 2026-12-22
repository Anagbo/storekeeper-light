// Text a person typed (a shop name) must never run as a formula in a spreadsheet. One that starts with = + - or @
// (also after spaces, a tab or a new line) gets a leading single quote, in the CSV and in the Excel file alike.
const FORMULA_START = /^\s*[=+\-@]/;

export function safeText(value) {
  const text = String(value ?? "");
  return FORMULA_START.test(text) ? `'${text}` : text;
}
