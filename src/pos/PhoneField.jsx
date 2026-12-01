import { useState } from "react";
import { currentShopCountry } from "../db/shopState.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { isValidPhone, phoneExample, toInternationalPhone } from "../lib/phoneNumber.js";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";

// One behaviour for every phone field (New supplier, New person, the contact editor), phone and wide.
// The number is checked when the person leaves the field and on Save, never while the first digits are
// still being typed. A bad number blocks Save and shows "Enter a valid mobile number, like 024 123 4567"
// directly under the field (red border, red text), linked with aria-describedby and aria-invalid. The
// message goes as soon as the number is valid. What was typed stays as typed.
// 1G-2: the rule and the example are the open shop's country (Ghana: 024 123 4567).
export function usePhoneCheck(phone) {
  const [checked, setChecked] = useState(false);
  const country = currentShopCountry();
  const valid = isValidPhone(phone ?? "", country);
  // Valid again: forget the check, so a new mistake waits for the next leave or Save.
  if (checked && valid) setChecked(false);
  const showError = checked && !valid;
  return {
    valid,
    showError,
    error: showError ? t("contact.invalidPhone", { example: phoneExample(country) }) : "",
    onBlur() { if (!valid) setChecked(true); },
    // Call on Save: shows the message and returns false for a bad number, true otherwise.
    check() {
      if (!valid) setChecked(true);
      return valid;
    }
  };
}

// A field that shows the country prefix ("GH +233") holds only the national digits: +233598368442,
// 233598368442 and 0598368442 all show 598368442. A complete number goes through the one rule
// (toInternationalPhone); while typing, the digits are kept without a leading trunk 0, and a calling
// code is dropped once the digits are longer than a national number. Sending is unchanged: the auth
// client makes the international form from these digits.
export function nationalPhoneDigits(value, country = currentShopCountry()) {
  const entry = COUNTRIES[country] ?? COUNTRIES[DEFAULT_COUNTRY];
  const international = toInternationalPhone(String(value ?? ""), entry.code);
  if (international) return international.slice(1 + entry.callingCode.length);
  let digits = String(value ?? "").replace(/\D/g, "");
  const longest = Math.max(...entry.phone.nationalLengths);
  if (digits.startsWith(`00${entry.callingCode}`)) digits = digits.slice(2 + entry.callingCode.length);
  else if (digits.length > longest && digits.startsWith(entry.callingCode)) digits = digits.slice(entry.callingCode.length);
  return digits.replace(/^0+/, "");
}

// Props for the <input>: the red border is the caller's (each form has its own border width).
// The message id is linked only while there is a line to read (the error, or a helper line).
export function phoneInputProps(check, messageId, { hint = false } = {}) {
  return { "aria-invalid": check.showError, "aria-describedby": check.showError || hint ? messageId : undefined, onBlur: check.onBlur };
}

// The line under the field: the error (15px, 17px on wide) when there is one, else the helper line.
export function PhoneFieldMessage({ id, check, hint = "" }) {
  const wide = useLayoutContext().mode !== "phone";
  if (check.showError) {
    return <span id={id} role="alert" data-phone-error="" className={`mt-1 block font-semibold text-rose-900 ${wide ? "text-[17px]" : "text-[15px]"}`}>{check.error}</span>;
  }
  if (!hint) return <span id={id} hidden />;
  return <span id={id} className="mt-1 block text-[15px] font-normal text-[#475569]">{hint}</span>;
}
