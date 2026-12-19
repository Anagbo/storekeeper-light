import { useEffect, useRef, useState } from "react";
import { setLockPin } from "../sync/ownerLock.js";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { useBackBlock } from "./browserBack.js";
import { FOCUSABLE, trapTabTarget } from "./dialogFocus.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { useKeyboardInset, useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// The owner lock's sheets (rules_global.owner_lock points 3, 5 and 6), built as the seller PIN's (SellerPin.jsx):
// a bottom sheet on the phone, a dialog on wide. PosApp opens them from the Lock and Unlock rows of the Menu and
// closes them on the phone's Back. A typed PIN lives only in the sheet's own state.

function LockSheet({ titleId, onClose, children }) {
  const wide = useWideDialogs();
  const keyboard = useKeyboardInset();
  const panelRef = useRef(null);
  if (wide) return <WideDialog labelledBy={titleId} onClose={onClose}>{children}</WideDialog>;
  // Escape closes and Tab stays inside, as WideDialog does on wide.
  function onKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") {
      const active = document.activeElement;
      const target = trapTabTarget([...panelRef.current.querySelectorAll(FOCUSABLE)], active, { shift: event.shiftKey, inside: panelRef.current.contains(active) });
      if (target) { event.preventDefault(); target.focus(); }
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" data-owner-lock-sheet="" onKeyDown={onKeyDown} style={keyboard ? { paddingBottom: keyboard } : undefined}>
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="safe-bottom relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[24px] bg-white p-5 shadow-2xl" style={keyboard ? { maxHeight: `calc(90dvh - ${keyboard}px)` } : undefined}>
        {children}
      </section>
    </div>
  );
}

const TITLE = "break-words text-xl font-title text-[#0F172A]";

function CancelButton(props) {
  const wide = useWideDialogs();
  return <PosSecondaryButton type="button" {...props} className={`w-full${wide ? " max-w-[240px] self-center" : ""}`}>{t("staff.cancel")}</PosSecondaryButton>;
}

// The first Lock: the PIN typed twice, then the phone locks. The lock remounts the app (src/sync/ownerLock.js), and
// this sheet goes with it; a failure keeps it open and says that the phone is not locked.
export function SetLockPin({ onCancel, save = setLockPin }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveRef = useRef(null);
  useShowAboveKeyboard(saveRef, "lock");
  useBackBlock(busy);
  const full = isFullPin(pin, SELLER_PIN_LENGTH);
  const fullAgain = isFullPin(again, SELLER_PIN_LENGTH);
  const ready = full && fullAgain && pin === again;
  // One hint at a time: why Save and lock cannot be pressed.
  let reason = "";
  if (!full) reason = t("sharedPhone.pinNeeded");
  else if (!fullAgain) reason = t("sharedPhone.pinAgainNeeded");
  else if (pin !== again) reason = t("sharedPhone.pinMismatch");

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await save(pin);
    } catch (error) {
      console.warn("The phone could not be locked.", error?.name);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const cancel = () => { if (!busy) onCancel(); };
  const change = (setter) => (value) => { setter(value); setFailed(false); };

  return (
    <LockSheet titleId="owner-lock-title" onClose={cancel}>
      <form data-owner-lock-set="" data-thin-ring="" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <h2 id="owner-lock-title" className={TITLE}>{t("ownerLock.setTitle")}</h2>
        <p className="text-[17px] font-body text-[#0F172A]">{t("ownerLock.setBody")}</p>
        <PinField id="owner-lock-pin" label={t("ownerLock.pin")} value={pin} onChange={change(setPin)} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" autoFocus />
        <PinField id="owner-lock-pin-again" label={t("sharedPhone.pinAgain")} value={again} onChange={change(setAgain)} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" />
        {failed && <AuthErrorLine id="owner-lock-failed">{t("ownerLock.failed")}</AuthErrorLine>}
        {reason && <FieldHint id="owner-lock-reason">{reason}</FieldHint>}
        <div ref={saveRef} className="scroll-mb-4">
          <PosPrimaryButton type="submit" disabled={!ready || busy} aria-describedby={reason ? "owner-lock-reason" : undefined}>{busy ? t("sharedPhone.saving") : t("ownerLock.save")}</PosPrimaryButton>
        </div>
        <CancelButton onClick={cancel} disabled={busy} />
      </form>
    </LockSheet>
  );
}
