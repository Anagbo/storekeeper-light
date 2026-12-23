import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { tidyPersonName } from "../lib/personName.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { findDuplicatePerson, personNameKey } from "./duplicatePerson.js";
import { PhoneInput, TextInput } from "./fields.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import { PhoneFieldMessage, phoneInputProps, usePhoneCheck } from "./PhoneField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

const FIELD = "h-[52px] w-full min-w-0 rounded-[14px] border border-slate-500 bg-white px-3.5 text-lg font-input text-[#0F172A]";

// 46 Edit supplier: the New supplier fields of 45 (name and optional phone), pre-filled. Save updates
// the same supplier; Cancel, Back, Escape and a scrim tap keep nothing.
export default function SupplierEditor({ supplier, onClose, onSave }) {
  const wideDialog = useWideDialogs();
  const [name, setName] = useState(supplier.name ?? "");
  const [phone, setPhone] = useState(supplier.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useBackBlock(busy);
  useBackHandler(true, onClose);
  const others = useLiveQuery(() => db.suppliers.toArray(), [], []).filter((other) => other.id !== supplier.id);
  // rules_global.duplicate_person: a name cannot be changed into another supplier's name.
  const taken = personNameKey(name) !== personNameKey(supplier.name) && findDuplicatePerson(others, { name })?.by === "name";
  const phoneCheck = usePhoneCheck(phone);
  const formErrors = useFormErrors([["name", name.trim() ? "" : t("supplier.nameRequired")]]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const phoneOk = phoneCheck.check();
    if (!formErrors.check() || !phoneOk || taken) return;
    setBusy(true);
    try {
      await onSave({ supplierId: supplier.id, name: tidyPersonName(name), phone: phone.trim() });
      onClose();
    } catch (saveError) {
      console.error("Could not save the supplier.", saveError);
      setError(t("supplier.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form data-supplier-editor="" onSubmit={(event) => void submit(event)} noValidate className="flex min-w-0 flex-col gap-3">
      <SheetHeader title={t("supplier.editTitle")} titleId="supplier-editor-title" onClose={onClose} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
      <label className="block">
        <span className="mb-1.5 block text-[17px] font-name text-slate-600">{t("expense.supplierName")}</span>
        <TextInput fieldType="supplierName" autoCapitalize="words" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} {...fieldErrorProps(formErrors.field === "name", "edit-supplier-error")} className={FIELD} />
      </label>
      {taken && <p data-duplicate-rename="" role="status" className="text-helper font-body text-[#475569]">{t("duplicate.rename")}</p>}
      <label className="block">
        <span className="mb-1.5 block text-[17px] font-name text-slate-600">{t("expense.supplierPhone")}</span>
        <PhoneInput value={phone} onChange={(event) => { setPhone(event.target.value); setError(""); }} {...phoneInputProps(phoneCheck, "edit-supplier-phone-message")} className={phoneCheck.showError ? FIELD.replace("border-slate-500", "border-status-red-900") : FIELD} />
        <PhoneFieldMessage id="edit-supplier-phone-message" check={phoneCheck} />
      </label>
      {(formErrors.message || error) && <p id={formErrors.message ? "edit-supplier-error" : undefined} role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message || error}</p>}
      <PosPrimaryButton type="submit" disabled={busy} className="w-full">{busy ? t("expense.saving") : t("expense.save")}</PosPrimaryButton>
      <PosSecondaryButton type="button" disabled={busy} onClick={onClose} className="w-full">{t("expense.cancel")}</PosSecondaryButton>
    </form>
  );

  if (wideDialog) {
    return <WideDialog labelledBy="supplier-editor-title" onClose={() => { if (!busy) onClose(); }}>{form}</WideDialog>;
  }
  return (
    <section role="dialog" aria-modal="true" aria-labelledby="supplier-editor-title" className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
      <div className={`safe-bottom relative max-h-[92dvh] w-full min-w-0 max-w-md overflow-y-auto ${SHEET_EDGE} bg-white p-4 pt-5 sm:rounded-[28px] sm:border`}><SheetHandle phoneOnly />{form}</div>
    </section>
  );
}
