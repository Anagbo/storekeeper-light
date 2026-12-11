import assert from "node:assert/strict";
import test from "node:test";
import { hasUsablePhone, isValidPhone } from "../src/lib/phoneNumber.js";

test("isValidPhone: empty is valid, the field is optional", () => {
  for (const value of ["", "   ", undefined, null]) assert.equal(isValidPhone(value), true, JSON.stringify(value));
  assert.equal(hasUsablePhone(""), false);
});

test("isValidPhone: Ghana mobile numbers in every accepted form", () => {
  for (const value of ["024 123 4567", "0241234567", "+233 24 123 4567", "233241234567", "00233241234567", "241234567", "(024) 123-4567"]) {
    assert.equal(isValidPhone(value), true, value);
    assert.equal(hasUsablePhone(value), true, value);
  }
});

test("isValidPhone: too long, too short, letters, wrong start, landline", () => {
  for (const value of ["369999955258444785", "12345", "abc", "024 123 456a", "02412345678", "030 123 4567", "+44 24 123 4567"]) {
    assert.equal(isValidPhone(value), false, value);
    assert.equal(hasUsablePhone(value), false, value);
  }
});

test("nationalPhoneDigits: every typed or pasted format gives the national digits", async () => {
  const { nationalPhoneDigits } = await import("../src/lib/phoneNumber.js");
  for (const value of ["024 123 4567", "0241234567", "024-123-4567", "+233 24 123 4567", "233241234567", "(024) 123 4567", "00233241234567", "241234567", "24 123 4567"]) {
    assert.equal(nationalPhoneDigits(value, "GH"), "241234567", value);
  }
  assert.equal(nationalPhoneDigits("+233 24 12", "GH"), "2412", "a partial paste with the plus");
  assert.equal(nationalPhoneDigits("0", "GH"), "");
  for (const value of ["", "   ", "abc", undefined, null]) assert.equal(nationalPhoneDigits(value, "GH"), "", String(value));
  assert.equal(nationalPhoneDigits("24a1b23c4567", "GH"), "241234567", "letters are ignored");
  assert.equal(nationalPhoneDigits("2412345678901234", "GH"), "241234567", "too long keeps 9");
});
