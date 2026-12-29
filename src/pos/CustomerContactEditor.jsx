import { useState } from "react";
import { isValidGhanaCardNumber, normalizeGhanaCardNumber } from "../lib/ghanaCardNumber.js";
import { formatGhanaCard } from "../utils/formatters.js";
import { PhoneFieldMessage, phoneInputProps, usePhoneCheck } from "./PhoneField.jsx";
import { PosPrimaryButton } from "./PosComponents.jsx";
import { PhoneInput, TextInput } from "./fields.jsx";
import { phoneForField } from "../lib/phoneNumber.js";
import { posText as t } from "./i18n.js";
import { displayName } from "../lib/displayName.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { DialogButtons } from "./WideDialog.jsx";
import CustomerPriceLevel, { useCustomerPriceLevel } from "./CustomerPriceLevel.jsx";

// The one customer form (price levels design, section 13): phone, Ghana Card, price levels, Save contact. The sheet
// below draws it for Owed, Sell and the Customers screen; the wide Customers screen draws it in its right pane.
// onSaved: after a save that worked. onBusy: told while a save runs. extra: a second action (See details), under
// Save contact; with `row` (the wide Customers pane) both are on one row under a thin divider, extra at the left.
export function CustomerContactForm({ customer, onSave, onSaved, onBusy, extra = null, row = false }) {
  // rules_global.small_fixes_221: the field shows the local form. While it still says what it showed (at the start,
  // or at the last save), no phone is sent, so the stored number is left exactly as it is.
  const [shownPhone, setShownPhone] = useState(() => phoneForField(customer.phone ?? ""));
  const [phone, setPhone] = useState(shownPhone);
  const [ghanaCardNumber, setGhanaCardNumber] = useState(formatGhanaCard(customer.ghanaCardNumber ?? ""));
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const priceLevel = useCustomerPriceLevel(customer.customerId ?? customer.id);
  // The phone is checked on leaving the field and on Save; its message is under the field (PhoneField).
  const phoneCheck = usePhoneCheck(phone);
  // rules_global.form_errors: shown after Save with a problem, gone as soon as it is fixed.
  const formErrors = useFormErrors([
    ["ghanaCard", isValidGhanaCardNumber(ghanaCardNumber) ? "" : t("credit.invalidGhanaCard")]
  ]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const phoneOk = phoneCheck.check();
    if (!formErrors.check() || !phoneOk) return;

    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      await onSave({
        customerId: customer.customerId ?? customer.id,
        name: customer.name,
        phone: phone === shownPhone ? undefined : phone.trim(),
        ghanaCardNumber: normalizeGhanaCardNumber(ghanaCardNumber),
        ...priceLevel.changes
      });
      setShownPhone(phone);
      onSaved?.();
    } catch (saveError) {
      console.error("Could not save customer contact details.", saveError);
      setError(t("contact.saveFailed"));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  const save = (
    <PosPrimaryButton type="submit" disabled={busy} className={row ? "w-auto! min-w-40 max-w-60" : ""}>{busy ? t("contact.saving") : t("contact.save")}</PosPrimaryButton>
  );

  return (
    <>
      <p className="mt-1 text-helper text-slate-700">{t("contact.explanation")}</p>
      <form data-customer-form="" onSubmit={(event) => void submit(event)} className="mt-4 flex flex-col gap-3">
        <label className="block text-[17px] font-name">
          {t("credit.phone")}
          <PhoneInput
            maxLength="30"
            value={phone}
            onChange={(event) => { setPhone(event.target.value); setError(""); }}
            {...phoneInputProps(phoneCheck, "contact-phone-hint", { hint: true })}
            className={`mt-1 h-14 w-full rounded-2xl border px-3 text-lg font-input ${phoneCheck.showError ? "border-status-red-900" : "border-slate-500"}`}
          />
          <PhoneFieldMessage id="contact-phone-hint" check={phoneCheck} hint={t("contact.phoneHint")} />
        </label>
        <label className="block text-[17px] font-name">
          {t("credit.ghanaCard")}
          <TextInput
            fieldType="freeText"
            hint="ghanaCard"
            autoCapitalize="characters"
            maxLength="15"
            value={ghanaCardNumber}
            onChange={(event) => { setGhanaCardNumber(formatGhanaCard(event.target.value)); setError(""); }}
            {...fieldErrorProps(formErrors.field === "ghanaCard", "contact-error")}
            className="mt-1 h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg font-input"
          />
          <span className="block text-helper font-body text-[#475569]">{t("credit.ghanaCardHint")}</span>
        </label>
        <CustomerPriceLevel field={priceLevel} onChoose={() => setError("")} />
        {(formErrors.message || error) && <p id={formErrors.message ? "contact-error" : undefined} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message || error}</p>}
        {row ? (
          <div data-customer-actions="" className="flex items-stretch justify-between gap-3 border-t border-edge pt-3">
            {extra || <span />}
            {save}
          </div>
        ) : (
          <>
            <DialogButtons noCancel>{save}</DialogButtons>
            {extra}
          </>
        )}
      </form>
    </>
  );
}

export default function CustomerContactEditor({ customer, onClose, onSave, extra = null }) {
  const [busy, setBusy] = useState(false);
  useBackHandler(true, onClose);

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="contact-editor-title" className={`safe-bottom relative max-h-[92dvh] w-full max-w-xl overflow-y-auto ${SHEET_EDGE} bg-white p-5 shadow-xl sm:rounded-[28px] sm:border`}>
        <SheetHandle phoneOnly />
        <SheetHeader title={t("contact.title", { name: displayName(customer.name) })} titleId="contact-editor-title" onClose={onClose} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        <CustomerContactForm customer={customer} onSave={onSave} onSaved={onClose} onBusy={setBusy} extra={extra} />
      </section>
    </div>
  );
}
