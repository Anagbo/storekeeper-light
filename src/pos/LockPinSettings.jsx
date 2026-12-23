// --- Settings: Change lock PIN and Remove lock PIN (rules_global.owner_lock point 3) ---
// Loaded with the Settings screens; Set and Unlock, which the Menu opens, are in OwnerLock.jsx with the shared sheet.
import { useEffect, useRef, useState } from "react";
import { changeLockPin, lockWaitSeconds, removeLockPin, useMayChangeLockPin } from "../sync/ownerLock.js";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { focusElement, returnFocusTarget } from "./dialogFocus.js";
import { posText as t } from "./i18n.js";
import { CancelButton, LockSheet, useLockWait, WaitLines } from "./OwnerLock.jsx";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SheetHeader } from "./ScreenHeader.jsx";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import { DialogButtons } from "./WideDialog.jsx";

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
        <DialogButtons buttonsRef={buttonsRef} className="scroll-mb-4">
          <PosSecondaryButton type="submit" tone="danger" disabled={!ready || busy} aria-describedby={blockedBy ?? (reason ? "owner-lock-reason" : undefined)}>{t("ownerLock.removePin")}</PosSecondaryButton>
          <PosSecondaryButton type="button" onClick={cancel} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
        </DialogButtons>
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
