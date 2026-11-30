import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getShopState, updateShopState } from "../src/db/shopState.js";
import { shopCountryFields } from "../src/lib/countries.js";
import { whatsAppDigits } from "../src/lib/openWhatsApp.js";
import { hasUsablePhone, isValidPhone, phoneExample } from "../src/lib/phoneNumber.js";
import { matchesSearch, nationalNumber } from "../src/lib/phoneSearch.js";
import { normalizeWhatsAppPhone } from "../src/utils/whatsapp.js";

// Data model 1G-2 step 3: the phone rule is the shop's country (src/lib/countries.js). Ghana behaves
// exactly as before; a Nigeria shop accepts Nigerian numbers and links them with 234.

const initial = { ...getShopState() };
afterEach(() => updateShopState({ country: initial.country, currency: initial.currency, currencyExponent: initial.currencyExponent }));
const inShop = (country) => updateShopState(shopCountryFields(country));

// The Ghana rule as it was before 1G-2 (commit 231d34d), kept as the reference.
function ghanaBefore(customerPhone) {
  if (typeof customerPhone !== "string" || !customerPhone.trim()) return null;
  const input = customerPhone.trim();
  if (!/^[+0-9\s().-]+$/.test(input)) return null;
  if (input.indexOf("+") > 0 || (input.match(/\+/g) ?? []).length > 1) return null;
  if (/[()]/.test(input.replace(/\(\s*\d+\s*\)/g, ""))) return null;
  let digits = input.replace(/\D/g, "");
  if (input.startsWith("+")) { if (!digits.startsWith("233")) return null; }
  else if (digits.startsWith("00")) { digits = digits.slice(2); if (!digits.startsWith("233")) return null; }
  else if (digits.length === 10 && digits.startsWith("0")) digits = `233${digits.slice(1)}`;
  else if (digits.length === 9) digits = `233${digits}`;
  else if (!(digits.length === 12 && digits.startsWith("233"))) return null;
  if (!/^233[0-9]{9}$/.test(digits) || !/^(?:2[0-9]|5[0-9])/.test(digits.slice(3))) return null;
  return `+${digits}`;
}

const GHANA_CASES = [
  "024 123 4567", "0241234567", "241234567", "+233 24 123 4567", "233241234567", "00233241234567",
  "(024) 123-4567", "054.123.4567", "0201234567", "0591234567", "0301234567", "0801234567", "024123456",
  "02412345678", "+234 803 123 4567", "08031234567", "+2330241234567", "2330241234567", "24 123 456 7",
  "024+1234567", "++233241234567", "024 123 456a", "", "   ", "(024 123 4567", "0024 123 4567", "+233 54 999 0000",
  "233 50 123 4567", "0 24 123 4567", "-0241234567", "1234567890"
];

test("Ghana numbers behave exactly as before (default and GH shop)", () => {
  for (const value of GHANA_CASES) {
    assert.equal(normalizeWhatsAppPhone(value), ghanaBefore(value), `default: ${JSON.stringify(value)}`);
    assert.equal(normalizeWhatsAppPhone(value, "GH"), ghanaBefore(value), `GH: ${JSON.stringify(value)}`);
  }
  assert.equal(phoneExample(), "024 123 4567");
  assert.equal(isValidPhone("024 123 4567"), true);
  assert.equal(isValidPhone(""), true, "empty is valid: the field is optional");
});

test("a Nigerian number is valid for an NG shop and invalid for a GH shop", () => {
  for (const value of ["0803 123 4567", "08031234567", "8031234567", "+234 803 123 4567", "2348031234567", "002348031234567", "0901 234 5678", "0705 555 1234"]) {
    assert.equal(normalizeWhatsAppPhone(value, "NG"), `+234${nationalNumber(value, "NG")}`, `NG: ${value}`);
    assert.equal(isValidPhone(value, "NG"), true, `NG: ${value}`);
    assert.equal(isValidPhone(value, "GH"), false, `GH: ${value}`);
  }
  for (const value of ["024 123 4567", "+233 24 123 4567", "0603 123 4567", "0803 123 456", "+234 0803 123 4567"]) {
    assert.equal(isValidPhone(value, "NG"), false, `NG refuses ${value}`);
  }
  inShop("NG");
  assert.equal(isValidPhone("0803 123 4567"), true, "the open shop's country is the default");
  assert.equal(hasUsablePhone("0241234567"), false);
  assert.equal(phoneExample(), "0803 123 4567");
  assert.equal(normalizeWhatsAppPhone("0241234567", "KE"), null, "an unknown country accepts nothing");
});

test("the WhatsApp link uses the shop country's calling code", () => {
  assert.equal(whatsAppDigits("024 123 4567"), "233241234567");
  assert.equal(whatsAppDigits("0803 123 4567"), "", "not a Ghana number");
  inShop("NG");
  assert.equal(whatsAppDigits("0803 123 4567"), "2348031234567");
  assert.equal(whatsAppDigits("024 123 4567"), "");
});

test("phone search finds a number typed with or without the country code, in each country", () => {
  for (const query of ["024 123 4567", "24 123 4567", "+233 24 123 4567", "233 24 123 4567", "00233 24 123 4567"]) {
    assert.equal(matchesSearch(query, "Ama", "0241234567"), true, `GH stored local: ${query}`);
    assert.equal(matchesSearch(query, "Ama", "+233241234567"), true, `GH stored international: ${query}`);
  }
  assert.equal(matchesSearch("0803 123 4567", "Ama", "0241234567"), false);
  inShop("NG");
  for (const query of ["0803 123 4567", "803 123 4567", "+234 803 123 4567", "234 803 123 4567", "00234 803 123 4567"]) {
    assert.equal(matchesSearch(query, "Chidi", "08031234567"), true, `NG stored local: ${query}`);
    assert.equal(matchesSearch(query, "Chidi", "+2348031234567"), true, `NG stored international: ${query}`);
  }
  assert.equal(matchesSearch("0805 000 0000", "Chidi", "08031234567"), false);
});
