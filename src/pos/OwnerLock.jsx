import { useEffect, useRef, useState } from "react";
import { lockWaitSeconds, setLockPin, unlock } from "../sync/ownerLock.js";
import { AuthErrorLine, FieldHint, TextLink } from "./AuthForm.jsx";
import { useBackBlock } from "./browserBack.js";
import { FOCUSABLE, trapTabTarget } from "./dialogFocus.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { useOnline } from "./useOnline.js";
import { useKeyboardInset,useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// The owner lock's sheets (rules_global.owner_lock points 3, 5 and 6), built as the seller PIN's (SellerPin.jsx):
// a bottom sheet on the phone, a dialog on wide. PosApp opens Set and Unlock from the Lock and Unlock rows of the Menu
// and closes them on the phone's Back; Change and Remove open from Settings (LockPinSettings.jsx). A typed PIN
// lives only in the sheet's own state.

// Correct this delivery (CorrectDelivery.jsx) is the same sheet, with its own mark.
export function LockSheet({ titleId, mark = "data-owner-lock-sheet", onClose, children }) {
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
    <div className="fixed inset-0 z-50 flex items-end justify-center" {...{ [mark]: "" }} onKeyDown={onKeyDown} style={keyboard ? { paddingBottom: keyboard } : undefined}>
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`safe-bottom relative max-h-[90dvh] w-full max-w-md overflow-y-auto ${SHEET_EDGE} bg-white p-5 shadow-2xl`} style={keyboard ? { maxHeight: `calc(90dvh - ${keyboard}px)` } : undefined}>
        <SheetHandle />
        {children}
      </section>
    </div>
  );
}

export function CancelButton(props) {
  return <PosSecondaryButton type="button" {...props} className="w-full">{t("staff.cancel")}</PosSecondaryButton>;
}

// Lock was tapped with a PIN already set and the phone did not lock: a line over the top of the page, where the
// signed-in line is (SignedInLine.jsx), until the person goes to another screen or taps Lock again.
export function LockFailedLine({ wide = false }) {
  return (
    <div data-owner-lock-failed="" className={`pointer-events-none absolute z-20 ${wide ? "right-8 top-6 max-w-[560px]" : "left-4 right-4 top-3.5 sm:left-6 sm:right-6"}`}>
      <div className="rounded-[14px] border-2 border-status-error bg-white px-4 py-3"><AuthErrorLine>{t("ownerLock.failed")}</AuthErrorLine></div>
    </div>
  );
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
        <SheetHeader title={t("ownerLock.setTitle")} titleId="owner-lock-title" onClose={cancel} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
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

// The 1-minute wait after 5 wrong tries, one for Unlock, Change and Remove (src/sync/ownerLock.js keeps the tries): it
// is also read as a sheet opens, when it may already be running.
export function useLockWait(readWait, now) {
  const [waitUntil, setWaitUntil] = useState(0);
  const [, setTick] = useState(0);
  const waitFor = (seconds) => setWaitUntil(now() + seconds * 1000);

  useEffect(() => {
    let live = true;
    readWait().then((seconds) => { if (live && seconds > 0) waitFor(seconds); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const seconds = Math.max(0, Math.ceil((waitUntil - now()) / 1000));
  const waiting = seconds > 0;
  // The countdown moves each second while the wait runs.
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  return { waiting, seconds, waitFor };
}

export function WaitLines({ seconds }) {
  return (
    <div id="owner-lock-wait" className="flex flex-col gap-1">
      <AuthErrorLine>{t("sellerPin.tooMany")}</AuthErrorLine>
      <p role="timer" className="text-[17px] font-name text-[#334155]">{seconds === 1 ? t("sellerPin.waitOne") : t("sellerPin.wait", { seconds })}</p>
    </div>
  );
}

// Unlock: the PIN is checked on the phone (offline too) as soon as four digits are typed. Forgot your PIN? opens
// Sign in (74) without signing out: a sign-in by the same owner unlocks (src/sync/auth.js), anything else leaves the
// phone locked and the session as it is.
export function UnlockPhone({ onCancel, onUnlocked, onForgot, check = unlock, readWait = lockWaitSeconds, now = () => Date.now() }) {
  const online = useOnline();
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const checking = useRef(false);
  const { waiting, seconds, waitFor } = useLockWait(readWait, now);

  async function tryPin(typed) {
    if (checking.current || waiting) return;
    checking.current = true;
    setBusy(true);
    try {
      const answer = await check(typed);
      if (answer.status === "ok") {
        onUnlocked();
        return;
      }
      if (answer.status === "wait") waitFor(answer.seconds);
      setWrong(answer.status === "wrong");
    } catch (error) {
      console.warn("The lock PIN could not be checked.", error?.name);
    } finally {
      checking.current = false;
      setPin("");
      setBusy(false);
    }
  }

  function type(next) {
    if (checking.current) return;
    setPin(next);
    if (next) setWrong(false);
    if (isFullPin(next, SELLER_PIN_LENGTH)) void tryPin(next);
  }

  return (
    <LockSheet titleId="owner-lock-title" onClose={onCancel}>
      <form data-owner-lock-unlock="" onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-3" noValidate>
        <SheetHeader title={t("ownerLock.unlockTitle")} titleId="owner-lock-title" onClose={onCancel} closeLabel={t("collect.close")} />
        <PinField id="owner-lock-pin" label={t("ownerLock.pin")} value={pin} onChange={type} length={SELLER_PIN_LENGTH} autoFocus disabled={waiting} invalid={wrong && !waiting} ariaInvalid={wrong || waiting} describedBy={waiting ? "owner-lock-wait" : wrong ? "owner-lock-wrong" : undefined} />
        {waiting ? (
          <WaitLines seconds={seconds} />
        ) : wrong ? (
          <AuthErrorLine id="owner-lock-wrong">{t("sellerPin.wrong")}</AuthErrorLine>
        ) : busy ? (
          <FieldHint>{t("sellerPin.checking")}</FieldHint>
        ) : null}
        <div className="flex flex-col">
          <TextLink onClick={onForgot} aria-describedby="owner-lock-forgot">{t("auth.forgotPin")}</TextLink>
          <p id="owner-lock-forgot" className="text-center text-helper font-body text-[#475569]">{online ? t("ownerLock.forgotLine") : t("signOut.offline")}</p>
        </div>
        <CancelButton onClick={onCancel} />
      </form>
    </LockSheet>
  );
}
