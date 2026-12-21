import { useEffect, useRef, useState } from "react";
import { changeLockPin, lockWaitSeconds, removeLockPin, setLockPin, unlock, useMayChangeLockPin } from "../sync/ownerLock.js";
import { AuthErrorLine, FieldHint, TextLink } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { FOCUSABLE, focusElement, returnFocusTarget, trapTabTarget } from "./dialogFocus.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SheetHeader } from "./ScreenHeader.jsx";
import { useOnline } from "./useOnline.js";
import { useKeyboardInset,useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// The owner lock's sheets (rules_global.owner_lock points 3, 5 and 6), built as the seller PIN's (SellerPin.jsx):
// a bottom sheet on the phone, a dialog on wide. PosApp opens Set and Unlock from the Lock and Unlock rows of the Menu
// and closes them on the phone's Back; Change and Remove open from Settings (LockPinSettings, below). A typed PIN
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
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="safe-bottom relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[24px] bg-white p-5 shadow-2xl" style={keyboard ? { maxHeight: `calc(90dvh - ${keyboard}px)` } : undefined}>
        {children}
      </section>
    </div>
  );
}

function CancelButton(props) {
  const wide = useWideDialogs();
  return <PosSecondaryButton type="button" {...props} className={`w-full${wide ? " max-w-[240px] self-center" : ""}`}>{t("staff.cancel")}</PosSecondaryButton>;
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
function useLockWait(readWait, now) {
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

function WaitLines({ seconds }) {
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
          <p id="owner-lock-forgot" className="text-center text-[17px] font-body text-[#475569]">{online ? t("ownerLock.forgotLine") : t("signOut.offline")}</p>
        </div>
        <CancelButton onClick={onCancel} />
      </form>
    </LockSheet>
  );
}

// --- Settings: Change lock PIN and Remove lock PIN (point 3) ---

// "Your lock PIN", asked before anything changes, with the wrong tries and the wait of Unlock. `run(pin)` does the
// change (src/sync/ownerLock.js) and answers ok, wrong or wait; a failed save changes nothing and says so.
function useYourPin({ run, onDone, readWait, now }) {
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const { waiting, seconds, waitFor } = useLockWait(readWait, now);
  const wrong = problem === "wrong" && !waiting;
  useBackBlock(busy);
  // A wrong PIN: type it again in its own field.
  useEffect(() => { if (wrong && !busy) globalThis.document?.getElementById?.("owner-lock-your-pin")?.focus(); }, [wrong, busy]);

  async function submit() {
    if (busy || waiting) return;
    setBusy(true);
    setProblem("");
    try {
      const answer = await run(pin);
      if (answer.status === "ok") {
        onDone();
        return;
      }
      setPin("");
      if (answer.status === "wait") waitFor(answer.seconds);
      else setProblem("wrong");
    } catch (error) {
      console.warn("The lock PIN could not be changed.", error?.name);
      setProblem("failed");
    } finally {
      setBusy(false);
    }
  }

  const field = (
    <>
      <PinField id="owner-lock-your-pin" label={t("ownerLock.yourPin")} value={pin} onChange={(next) => { setPin(next); setProblem(""); }} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" autoFocus disabled={waiting} invalid={wrong} ariaInvalid={wrong || waiting} describedBy={waiting ? "owner-lock-wait" : wrong ? "owner-lock-wrong" : undefined} />
      {waiting ? <WaitLines seconds={seconds} /> : wrong ? <AuthErrorLine id="owner-lock-wrong">{t("sellerPin.wrong")}</AuthErrorLine> : null}
    </>
  );
  const failedLine = problem === "failed" && <AuthErrorLine>{t("sharedPhone.changeFailed")}</AuthErrorLine>;
  // Why the button is off, when the field's own lines do not say it already.
  const blockedBy = waiting ? "owner-lock-wait" : wrong ? "owner-lock-wrong" : null;
  return { full: isFullPin(pin, SELLER_PIN_LENGTH), busy, submit, field, failedLine, blockedBy, clearProblem: () => setProblem("") };
}

export function ChangeLockPin({ onCancel, onDone, change = changeLockPin, readWait = lockWaitSeconds, now = () => Date.now() }) {
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const saveRef = useRef(null);
  useShowAboveKeyboard(saveRef, "lock");
  const yours = useYourPin({ run: (pin) => change(pin, next), onDone, readWait, now });
  const { busy, blockedBy } = yours;
  const fullNext = isFullPin(next, SELLER_PIN_LENGTH);
  const fullAgain = isFullPin(again, SELLER_PIN_LENGTH);
  let reason = "";
  if (!yours.full || !fullNext) reason = t("sharedPhone.pinNeeded");
  else if (!fullAgain) reason = t("sharedPhone.pinAgainNeeded");
  else if (next !== again) reason = t("sharedPhone.pinMismatch");
  const ready = !reason && !blockedBy;
  const type = (setter) => (value) => { setter(value); yours.clearProblem(); };
  const cancel = () => { if (!busy) onCancel(); };

  return (
    <LockSheet titleId="owner-lock-title" onClose={cancel}>
      <form data-owner-lock-change="" data-thin-ring="" onSubmit={(event) => { event.preventDefault(); if (ready) void yours.submit(); }} className="flex flex-col gap-3" noValidate>
        <SheetHeader title={t("ownerLock.changePin")} titleId="owner-lock-title" onClose={cancel} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        {yours.field}
        <PinField id="owner-lock-pin" label={t("ownerLock.newPin")} value={next} onChange={type(setNext)} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" />
        <PinField id="owner-lock-pin-again" label={t("sharedPhone.pinAgain")} value={again} onChange={type(setAgain)} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" />
        {yours.failedLine}
        {reason && !blockedBy && <FieldHint id="owner-lock-reason">{reason}</FieldHint>}
        <div ref={saveRef} className="scroll-mb-4">
          <PosPrimaryButton type="submit" disabled={!ready || busy} aria-describedby={blockedBy ?? (reason ? "owner-lock-reason" : undefined)}>{busy ? t("sharedPhone.saving") : t("sharedPhone.pinSave")}</PosPrimaryButton>
        </div>
        <CancelButton onClick={cancel} disabled={busy} />
      </form>
    </LockSheet>
  );
}

// Removed: the phone stays unlocked, and the next Lock asks for a new PIN.
export function RemoveLockPin({ onCancel, onDone, remove = removeLockPin, readWait = lockWaitSeconds, now = () => Date.now() }) {
  const yours = useYourPin({ run: remove, onDone, readWait, now });
  const { busy, blockedBy } = yours;
  const ready = yours.full && !blockedBy;
  const reason = yours.full ? "" : t("sharedPhone.pinNeeded");
  const cancel = () => { if (!busy) onCancel(); };
  const buttonsRef = useRef(null);
  useShowAboveKeyboard(buttonsRef, "lock");
  return (
    <LockSheet titleId="owner-lock-title" onClose={cancel}>
      <form data-owner-lock-remove="" data-thin-ring="" onSubmit={(event) => { event.preventDefault(); if (ready) void yours.submit(); }} className="flex flex-col gap-3" noValidate>
        <SheetHeader title={t("ownerLock.removeAsk")} titleId="owner-lock-title" onClose={cancel} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        {yours.field}
        {yours.failedLine}
        {busy ? <FieldHint>{t("sellerPin.checking")}</FieldHint> : reason && !blockedBy && <FieldHint id="owner-lock-reason">{reason}</FieldHint>}
        <div ref={buttonsRef} className="grid scroll-mb-4 grid-cols-2 gap-2">
          <PosSecondaryButton type="button" onClick={cancel} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
          <PosSecondaryButton type="submit" tone="danger" disabled={!ready || busy} aria-describedby={blockedBy ?? (reason ? "owner-lock-reason" : undefined)}>{t("ownerLock.removePin")}</PosSecondaryButton>
        </div>
      </form>
    </LockSheet>
  );
}

// The two buttons of the Settings account rows: only while the phone is unlocked and has a lock PIN of the signed-in
// owner, so there is none on a locked phone. The phone's Back closes a sheet; focus then goes back to its button
// (on wide WideDialog does that), or to the heading when Remove took the buttons away.
export function LockPinSettings({ auth, wide = false, buttonClass = "" }) {
  const shown = useMayChangeLockPin(auth);
  const [sheet, setSheet] = useState(null);
  const open = shown ? sheet : null;
  const close = () => setSheet(null);
  useBackHandler(open !== null, close);
  const opener = useRef(null);
  useEffect(() => {
    if (open) opener.current = open;
    else if (opener.current && !wide && typeof document !== "undefined") {
      focusElement(returnFocusTarget({ opener: null, selector: `[data-lock-pin-open="${opener.current}"]`, doc: document }));
      opener.current = null;
    }
  }, [open]);
  if (!shown) return null;
  return (
    <>
      <div className={wide ? "flex flex-wrap gap-2" : "flex flex-col gap-2"}>
        <PosSecondaryButton type="button" data-lock-pin-open="change" aria-haspopup="dialog" onClick={() => setSheet("change")} className={buttonClass}>{t("ownerLock.changePin")}</PosSecondaryButton>
        <PosSecondaryButton type="button" data-lock-pin-open="remove" aria-haspopup="dialog" onClick={() => setSheet("remove")} className={buttonClass}>{t("ownerLock.removePin")}</PosSecondaryButton>
      </div>
      {open === "change" && <ChangeLockPin onCancel={close} onDone={close} />}
      {open === "remove" && <RemoveLockPin onCancel={close} onDone={close} />}
    </>
  );
}
