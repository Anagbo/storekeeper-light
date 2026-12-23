import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { COUNTRIES } from "../lib/countries.js";
import { dropPendingUnlinks } from "../sync/auth.js";
import { reconnectShop } from "../sync/reconnect.js";
import { authFailure } from "./authFailure.js";
import { dropRecoveryCode, heldRecoveryCode } from "../sync/signInFlow.js";
import { AuthErrorLine, AuthFailureLine, AuthHelper, AuthPage, AuthTextField, FieldHint, IntroTile, refusedField } from "./AuthForm.jsx";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin } from "./PinField.jsx";
import { CopyReceiptButton, useCopiedFlag } from "./ReceiptActions.jsx";
import { PosActionBar, PosPrimaryButton, useTaskColumn } from "./PosComponents.jsx";
import { SOFT_TILE } from "./softTile.js";

// Sign-in screens 93 (Reconnect my shop) and 76 (Your recovery code) (sign-in mock, 30 Nov 2026); 75 (Connect my shop)
// and the PIN question before Settings > New recovery code are in ConnectShop.jsx. The PINs live only in screen state;
// the recovery code only in memory (signInFlow.js) until Done. Nothing here is a draft.

function ReconnectDetail({ label, value, detail }) {
  return (
    <dl className="flex flex-col gap-1.5">
      <dt className="text-[17px] font-name text-[#334155]">{label}</dt>
      <dd className={`${SOFT_TILE} flex min-h-14 min-w-0 items-center justify-between gap-3 px-4 py-2`}>
        <span className="min-w-0 break-words text-[19px] font-name text-[#0F172A]">{value}</span>
        {detail && <span className="shrink-0 text-[17px] text-[#475569]">{detail}</span>}
      </dd>
    </dl>
  );
}

// 93. The remembered shop and phone are read-only. The new PIN is kept in this form only.
export function ReconnectShop({ owner, onBack, onReconnected }) {
  const [name, setName] = useState(owner.ownerName ?? "");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const ready = Boolean(name.trim()) && isFullPin(pin) && pin === again;
  const disabledReason = busy ? "auth.reconnecting" : !ready ? "auth.reconnectRequired" : null;
  useBackHandler(busy, () => {});

  async function submit(event) {
    event.preventDefault();
    if (!ready || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await reconnectShop({ name: name.trim(), pin });
      setPin("");
      setAgain("");
      onReconnected();
    } catch (error) {
      if (error.code === "registration_failed") setFailure({ kind: "phoneNotReady" });
      else if (error.code === "phone_in_use") setFailure({ kind: "alreadyRegistered" });
      else setFailure(authFailure(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  const country = COUNTRIES[owner.country]?.name ?? owner.country;
  // Wide: the note is above the action bar at the bottom of the panel, the reason under the button.
  const wide = Boolean(useTaskColumn());
  const note = <AuthHelper>{t("auth.reconnectSelling")}</AuthHelper>;
  const reasonLine = disabledReason && <FieldHint id="reconnect-reason">{t(disabledReason)}</FieldHint>;
  return (
    <AuthPage title={t("auth.reconnectTitle")} onBack={() => { if (!submitting.current) onBack(); }}>
      <IntroTile strong={t("auth.reconnectIntroStrong")} after={t("auth.reconnectIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <ReconnectDetail label={t("auth.shop")} value={owner.shopName || t("app.defaultShopName")} detail={country} />
        <AuthTextField label={t("auth.yourName")} value={name} onChange={change(setName)} fieldType="personName" inputProps={{ autoCapitalize: "words", maxLength: 100 }} />
        <ReconnectDetail label={t("auth.yourPhone")} value={owner.ownerPhone} />
        <PinField label={t("auth.choosePin")} value={pin} onChange={change(setPin)} ariaInvalid={refusedField(failure, "pin")} describedBy={refusedField(failure, "pin") ? "reconnect-error" : undefined} />
        <PinField label={t("auth.choosePinAgain")} value={again} onChange={change(setAgain)} />
        <AuthFailureLine failure={failure} id="reconnect-error" refused="auth.phoneNotReady" onSignIn={failure?.kind === "shopHasAccount" ? onBack : undefined} />
        {wide ? note : reasonLine}
        <PosActionBar reason={wide ? reasonLine : null}>
          <PosPrimaryButton type="submit" disabled={Boolean(disabledReason)} aria-describedby={disabledReason ? "reconnect-reason" : undefined}>
            {busy && <LoaderCircle aria-hidden="true" size={18} className="shrink-0 motion-safe:animate-spin" />}
            {t("auth.reconnectTitle")}
          </PosPrimaryButton>
        </PosActionBar>
      </form>
      {!wide && note}
    </AuthPage>
  );
}

// 76. Shown once: Copy code, the tick row, Done (off until ticked). No Back, and the phone's back does
// nothing here, so the code cannot be skipped by accident. After Done the code is kept nowhere.
// notSignedIn (A6): a recovery refused because this phone belongs to someone else. The PIN and the
// code are new on the server, the person is not signed in here: the line says so, the code is dropped
// when the screen goes, and Done (onDone) leads to Sign in.
// Wiring 76 Copy code: the older way to copy (a hidden field and document.execCommand("copy")), for a
// page where the browser gives no clipboard (http://PC_IP on a phone). The field is emptied and removed
// at once; nothing is logged. True when the browser says it copied.
export function copyWithHiddenField(text, doc = globalThis.document) {
  if (!doc?.body || typeof doc.execCommand !== "function") return false;
  const box = doc.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.position = "fixed";
  box.style.opacity = "0";
  doc.body.appendChild(box);
  try {
    box.select();
    return doc.execCommand("copy") === true;
  } catch {
    return false;
  } finally {
    box.value = "";
    box.remove();
  }
}

export function RecoveryCode({ onDone, notSignedIn = false, clipboard = globalThis.navigator?.clipboard, fallbackCopy = copyWithHiddenField }) {
  const [code] = useState(() => heldRecoveryCode());
  const [written, setWritten] = useState(false);
  // UI polish 3: "Copied" for two seconds, the same flag as Copy receipt. Wiring 76 (12 Dec 2026): the
  // normal clipboard first, then the older copy; only when both fail, the label stays and a quiet line
  // under the button says to write the code down. The code is never logged.
  const [copied, showCopied] = useCopiedFlag();
  const [copyFailed, setCopyFailed] = useState(false);
  useBackHandler(true, () => {});
  // A6: a refused 77 also stops retrying its unlink when this screen closes.
  useEffect(() => (notSignedIn ? () => { dropRecoveryCode(); dropPendingUnlinks(); } : undefined), [notSignedIn]);

  async function copy() {
    setCopyFailed(false);
    if (clipboard?.writeText) {
      try {
        await clipboard.writeText(code);
        showCopied();
        return;
      } catch {
        // Refused: the older way next.
      }
    }
    if (fallbackCopy(code)) showCopied();
    else setCopyFailed(true);
  }

  function done() {
    if (!written) return;
    dropRecoveryCode();
    onDone();
  }

  // Wide: the note is above the action bar at the bottom of the panel.
  const wide = Boolean(useTaskColumn());
  const note = <p data-auth-helper="" className="text-center text-[17px] font-body text-[#0F172A]">{t("auth.lostBoth")}</p>;
  return (
    <AuthPage title={t("auth.recoveryTitle")}>
      <IntroTile strong={t("auth.recoveryIntroStrong")} after={t("auth.recoveryIntroAfter")} />
      {notSignedIn && <AuthErrorLine id="recovery-not-signed-in">{t("auth.recoveredPhoneUsedByOther")}</AuthErrorLine>}
      {/* Always one line (sweep_30b point 30): 30px, smaller only where the letters would not fit the tile. A letter of
          the widest mono font is 0.6em and the space after it 0.12em. */}
      <p data-recovery-code="" className={`amount-fit-container ${SOFT_TILE} px-4 py-5 text-center font-mono font-amount-big text-[#0F172A]`}>
        <span className="block whitespace-nowrap tracking-[0.12em]" style={{ fontSize: `min(30px, ${(100 / ((code?.length || 14) * 0.74)).toFixed(1)}cqi)` }}>{code}</span>
      </p>
      <PosActionBar pane={wide}><CopyReceiptButton look="other" onClick={() => void copy()} copied={copied} label={t("auth.copyCode")} /></PosActionBar>
      {copyFailed && <p role="status" data-copy-failed="" className="text-[17px] font-body text-[#475569]">{t("auth.copyCodeFailed")}</p>}
      <label data-written-row="" className="flex min-h-12 cursor-pointer items-center gap-3 text-[18px] font-name text-[#0F172A]">
        <input data-field-exempt="checkbox" type="checkbox" checked={written} onChange={(event) => setWritten(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-ring ${written ? "border-primary-alt bg-primary-alt text-on-primary" : "border-[#0F172A] bg-white"}`}>
          {written && <Check size={24} strokeWidth={3} />}
        </span>
        {t("auth.writtenDown")}
      </label>
      {wide && note}
      <PosActionBar><PosPrimaryButton type="button" disabled={!written} onClick={done}>{t("credit.done")}</PosPrimaryButton></PosActionBar>
      {!wide && note}
    </AuthPage>
  );
}
