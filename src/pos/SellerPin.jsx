import { useState } from "react";
import { FieldHint } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";

// 88 Seller PIN, OWNER SETS mode (from 89): "Set a seller PIN for {name}", four digits typed twice. The
// contents of the sheet (a dialog on wide) that 89 draws. The PIN lives only in this component's state:
// never in params, drafts, storage or logs, and it is gone when the sheet closes.
export function SellerPinOwnerSets({ name, online, busy, failed = false, wideDialog = false, onCancel, onSave }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const full = isFullPin(pin, SELLER_PIN_LENGTH);
  const fullAgain = isFullPin(again, SELLER_PIN_LENGTH);
  const ready = full && fullAgain && pin === again;
  // One hint at a time: why Save PIN cannot be pressed. Offline on the phone is the page's own line.
  let reason = "";
  if (!online) reason = wideDialog ? t("sharedPhone.offline") : "";
  else if (!full) reason = t("sharedPhone.pinNeeded");
  else if (!fullAgain) reason = t("sharedPhone.pinAgainNeeded");
  else if (pin !== again) reason = t("sharedPhone.pinMismatch");

  function submit(event) {
    event.preventDefault();
    if (!ready || !online || busy) return;
    onSave(pin);
  }

  return (
    <form data-seller-pin="" onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <h2 id="seller-pin-title" className="break-words text-xl font-title text-[#0F172A]">{t("sharedPhone.pinTitle", { name })}</h2>
      <PinField label={t("sharedPhone.pin")} value={pin} onChange={setPin} length={SELLER_PIN_LENGTH} autoFocus />
      <PinField label={t("sharedPhone.pinAgain")} value={again} onChange={setAgain} length={SELLER_PIN_LENGTH} />
      {failed && <p role="alert" data-seller-pin-failed="" className="text-[17px] font-name text-[#B91C1C]">{t("sharedPhone.pinFailed")}</p>}
      {reason && <FieldHint>{reason}</FieldHint>}
      <div className="grid grid-cols-2 gap-2">
        <PosSecondaryButton type="button" onClick={onCancel} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
        <PosPrimaryButton type="submit" disabled={!ready || !online || busy}>{busy ? t("sharedPhone.saving") : t("sharedPhone.pinSave")}</PosPrimaryButton>
      </div>
    </form>
  );
}
