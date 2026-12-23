import { useRef, useState } from "react";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";

// 88 Seller PIN, OWNER SETS mode (from 89): "Set a seller PIN for {name}", four digits typed twice. The
// contents of the sheet (a dialog on wide) that 89 draws. The PIN lives only in this component's state:
// never in params, drafts, storage or logs, and it is gone when the sheet closes. USE and CHANGE are in SellerPin.jsx.
export function SellerPinOwnerSets({ name, online, busy, error = "", wideDialog = false, planLine = "", offlineId, onCancel, onSave, onRemove }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const full = isFullPin(pin, SELLER_PIN_LENGTH);
  const fullAgain = isFullPin(again, SELLER_PIN_LENGTH);
  const ready = full && fullAgain && pin === again;
  // One hint at a time: why Save PIN cannot be pressed. Offline on the phone is the page's own line.
  let reason = "";
  if (!online) reason = wideDialog ? t("sharedPhone.offline") : "";
  else if (planLine) reason = planLine;
  else if (!full) reason = t("sharedPhone.pinNeeded");
  else if (!fullAgain) reason = t("sharedPhone.pinAgainNeeded");
  else if (pin !== again) reason = t("sharedPhone.pinMismatch");

  const saveRef = useRef(null);
  useShowAboveKeyboard(saveRef, "owner");

  function submit(event) {
    event.preventDefault();
    if (!ready || !online || busy || planLine) return;
    onSave(pin);
  }

  return (
    <form data-seller-pin="" data-thin-ring="" onSubmit={submit} className="safe-bottom flex flex-col gap-3" noValidate>
      <CardTitle as="h2" id="seller-pin-title" className="[overflow-wrap:anywhere]">{t("sharedPhone.pinTitle", { name })}</CardTitle>
      <PinField label={t("sharedPhone.pin")} value={pin} onChange={setPin} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" autoFocus />
      <PinField label={t("sharedPhone.pinAgain")} value={again} onChange={setAgain} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" />
      {online && error && <AuthErrorLine id="seller-pin-failed">{error}</AuthErrorLine>}
      {reason && <FieldHint>{reason}</FieldHint>}
      <div ref={saveRef} data-seller-pin-save="" className="scroll-mb-4">
        <PosPrimaryButton type="submit" disabled={!ready || !online || busy || Boolean(planLine)}>{busy ? t("sharedPhone.saving") : t("sharedPhone.pinSave")}</PosPrimaryButton>
      </div>
      <PosSecondaryButton type="button" onClick={onCancel} disabled={busy} className={`w-full${wideDialog ? " max-w-[240px] self-center" : ""}`}>{t("staff.cancel")}</PosSecondaryButton>
      {onRemove && (
        <PosSecondaryButton type="button" tone="danger" data-seller-pin-remove="" onClick={onRemove} disabled={busy || !online} aria-describedby={wideDialog ? undefined : offlineId} className={`mt-2 w-full${wideDialog ? " max-w-[240px] self-center" : ""}`}>
          {t("sharedPhone.removeFromPhone")}
        </PosSecondaryButton>
      )}
    </form>
  );
}
