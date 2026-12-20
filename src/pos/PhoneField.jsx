import { useState } from "react";
import { currentShopCountry } from "../db/shopState.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { isValidPhone, nationalPhoneDigits, phoneExample } from "../lib/phoneNumber.js";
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

// Re-exported so the Sign in fields keep their import; the one rule lives in src/lib/phoneNumber.js.
export { nationalPhoneDigits };

// Props for the <input>: the red border is the caller's (each form has its own border width).
// The message id is linked only while there is a line to read (the error, or a helper line).
export function phoneInputProps(check, messageId, { hint = false } = {}) {
  return { "aria-invalid": check.showError, "aria-describedby": check.showError || hint ? messageId : undefined, onBlur: check.onBlur };
}

// The line under the field: the error (15px, 17px on wide) when there is one, else the helper line.
export function PhoneFieldMessage({ id, check, hint = "" }) {
  const wide = useLayoutContext().mode !== "phone";
  if (check.showError) {
    return <span id={id} role="alert" data-phone-error="" className={`mt-1 block font-name text-status-red-900 ${wide ? "text-[17px]" : "text-[15px]"}`}>{check.error}</span>;
  }
  if (!hint) return <span id={id} hidden />;
  return <span id={id} className="mt-1 block text-[15px] font-body text-[#475569]">{hint}</span>;
}
