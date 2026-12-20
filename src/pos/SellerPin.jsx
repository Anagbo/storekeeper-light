import { useEffect, useRef, useState } from "react";
import { currentShopDatabase } from "../db/db.js";
import { makeSellerHash, verifySellerPin } from "../lib/sellerPinHash.js";
import { activeSyncEngine } from "../sync/engine.js";
import { clearResetNotice, clearTries, keepOwnPin, needsOwnPin, noteWrongTry, readTries } from "../sync/sellerList.js";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, SELLER_PIN_LENGTH } from "./PinField.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, SheetHeader } from "./ScreenHeader.jsx";
import { useKeyboardInset, useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// 88 Seller PIN, USE and CHANGE (shared phone, over 87; a dialog on wide). USE: "{name}, type your
// seller PIN"; the PIN is checked here against the kept salt and hash (offline too) as soon as four
// digits are typed. 5 wrong tries: a 1-minute wait with the field disabled and a countdown; tries and
// the wait are kept per person on the phone (src/sync/sellerList.js) and survive a reload. CHANGE,
// asked once after the owner set or reset the PIN: the person chooses their own, typed twice; it works
// at once and is sent at the next sync. The typed PIN lives only in this component's state.
export default function SellerPin({
  seller, list, onBack, onChosen,
  database = currentShopDatabase(), verify = verifySellerPin, makeHash = makeSellerHash,
  now = () => Date.now(), runSync = () => activeSyncEngine()?.run("sellerPin")
}) {
  const wide = useWideDialogs();
  const [mode, setMode] = useState("use");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [, setTick] = useState(0);
  const checking = useRef(false);
  // CHANGE: Save PIN stays above the keyboard, and so does the phone's bottom sheet.
  const saveRef = useRef(null);
  useShowAboveKeyboard(saveRef, mode === "change" ? mode : null);
  const keyboard = useKeyboardInset();
  const name = seller.name;
  const resetNotice = Boolean(list?.resetNotice?.[seller.userId]);

  useEffect(() => {
    let live = true;
    readTries(database, seller.userId).then((tries) => { if (live) setLockedUntil(tries.lockedUntil); }).catch(() => {});
    return () => { live = false; };
  }, [seller.userId]);

  const waitMs = Math.max(0, lockedUntil - now());
  const locked = waitMs > 0;
  // The countdown moves each second while the wait runs.
  useEffect(() => {
    if (!locked) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [locked]);

  async function check(typed) {
    if (checking.current || locked) return;
    checking.current = true;
    setBusy(true);
    try {
      if (await verify(typed, seller)) {
        await clearTries(database, seller.userId);
        if (resetNotice) await clearResetNotice(database, seller.userId);
        setPin("");
        if (needsOwnPin(list, seller)) setMode("change");
        else onChosen(seller);
        return;
      }
      const tries = await noteWrongTry(database, seller.userId, now());
      setLockedUntil(tries.lockedUntil);
      setWrong(true);
      setPin("");
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }

  function typeUse(next) {
    setPin(next);
    if (next) setWrong(false);
    if (isFullPin(next, SELLER_PIN_LENGTH)) void check(next);
  }

  const full = isFullPin(pin, SELLER_PIN_LENGTH);
  const fullAgain = isFullPin(again, SELLER_PIN_LENGTH);
  const ready = full && fullAgain && pin === again;
  let changeReason = "";
  if (!full) changeReason = t("sharedPhone.pinNeeded");
  else if (!fullAgain) changeReason = t("sharedPhone.pinAgainNeeded");
  else if (pin !== again) changeReason = t("sellerPin.notSame");

  async function saveOwn(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      await keepOwnPin(database, seller.userId, await makeHash(pin));
      setPin("");
      setAgain("");
      runSync();
      onChosen(seller);
    } finally {
      setBusy(false);
    }
  }

  const seconds = Math.ceil(waitMs / 1000);
  // The sheet's one way out was a Back button: it stays the 48px button at the right, with the same accessible name.
  const header = (title) => <SheetHeader title={title} titleId="seller-pin-title" onClose={onBack} closeLabel={t("items.back")} />;

  const body = mode === "use" ? (
    <form data-seller-pin-use="" onSubmit={(event) => { event.preventDefault(); if (full) void check(pin); }} className="flex flex-col gap-3" noValidate>
      {header(t("sellerPin.useTitle", { name }))}
      {resetNotice && <FieldHint>{t("sellerPin.resetByOwner")}</FieldHint>}
      <PinField label={t("sharedPhone.pin")} value={pin} onChange={typeUse} length={SELLER_PIN_LENGTH} autoFocus disabled={locked || busy} invalid={wrong && !locked} ariaInvalid={wrong || locked} describedBy={locked ? "seller-pin-wait" : wrong ? "seller-pin-wrong" : undefined} />
      {locked ? (
        <div id="seller-pin-wait" data-seller-pin-wait="" className="flex flex-col gap-1">
          <AuthErrorLine>{t("sellerPin.tooMany")}</AuthErrorLine>
          <p role="timer" className="text-[17px] font-name text-[#334155]">{seconds === 1 ? t("sellerPin.waitOne") : t("sellerPin.wait", { seconds })}</p>
        </div>
      ) : wrong ? (
        <AuthErrorLine id="seller-pin-wrong">{t("sellerPin.wrong")}</AuthErrorLine>
      ) : busy ? (
        <FieldHint>{t("sellerPin.checking")}</FieldHint>
      ) : null}
    </form>
  ) : (
    <form data-seller-pin-change="" data-thin-ring="" onSubmit={saveOwn} className="flex flex-col gap-3" noValidate>
      {header(t("sellerPin.changeTitle", { name }))}
      <PinField label={t("sellerPin.newPin")} value={pin} onChange={setPin} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" autoFocus />
      <PinField label={t("sharedPhone.pinAgain")} value={again} onChange={setAgain} length={SELLER_PIN_LENGTH} thinRing enterKeyHint="go" />
      {changeReason && <FieldHint>{changeReason}</FieldHint>}
      <div ref={saveRef} data-seller-pin-save="" className="scroll-mb-4">
        <PosPrimaryButton type="submit" disabled={!ready || busy}>{busy ? t("sharedPhone.saving") : t("sharedPhone.pinSave")}</PosPrimaryButton>
      </div>
    </form>
  );

  if (wide) return <WideDialog labelledBy="seller-pin-title" onClose={onBack}>{body}</WideDialog>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" data-seller-pin-sheet="" style={keyboard ? { paddingBottom: keyboard } : undefined}>
      <div aria-hidden="true" onClick={onBack} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section role="dialog" aria-modal="true" aria-labelledby="seller-pin-title" className="safe-bottom relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[24px] bg-white p-5 shadow-2xl" style={keyboard ? { maxHeight: `calc(90dvh - ${keyboard}px)` } : undefined}>
        {body}
      </section>
    </div>
  );
}

// 88 Seller PIN, OWNER SETS mode (from 89): "Set a seller PIN for {name}", four digits typed twice. The
// contents of the sheet (a dialog on wide) that 89 draws. The PIN lives only in this component's state:
// never in params, drafts, storage or logs, and it is gone when the sheet closes.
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
