import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { getMeta } from "../db/meta.js";
import { currentShopCountry, getShopState } from "../db/shopState.js";
import { currentShopName } from "../db/shops.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { dropPendingUnlinks, newRecoveryCode, registerShop } from "../sync/auth.js";
import { reconnectShop } from "../sync/reconnect.js";
import { authFailure } from "./authFailure.js";
import { startShopSync } from "../sync/engine.js";
import { dropRecoveryCode, heldRecoveryCode, holdRecoveryCode } from "../sync/signInFlow.js";
import { AuthErrorLine, AuthFailureLine, AuthHelper, AuthPage, AuthPhoneField, AuthTextField, FieldHint, IntroTile, refusedField, useAuthPhone } from "./AuthForm.jsx";
import { fieldErrorProps } from "./formErrors.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, pinsDiffer } from "./PinField.jsx";
import { CopyReceiptButton, useCopiedFlag } from "./ReceiptActions.jsx";
import { LeaveButton, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SOFT_TILE } from "./softTile.js";

// Sign-in screens 75 (Connect my shop) and 76 (Your recovery code), and the PIN question before
// Settings > New recovery code (sign-in mock, 30 Nov 2026). The PINs live only in screen state; the
// recovery code only in memory (signInFlow.js) until Done. Nothing here is a draft.

// 75. The shop (id, name and country) is the one open on this phone; the owner adds name, phone and
// a PIN. On success the tokens are kept by the auth client, the sync engine starts and 76 opens.
export function ConnectShop({ onBack, onNavigate }) {
  const shopName = currentShopName() || t("app.defaultShopName");
  const country = COUNTRIES[currentShopCountry()] ?? COUNTRIES[DEFAULT_COUNTRY];
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const phoneCheck = useAuthPhone(phone);
  const ready = Boolean(name.trim()) && phoneCheck.ready && isFullPin(pin) && pin === again;
  // Wiring 75 CONNECT PROGRESS: while the request runs, the same progress as 93 (the status line above
  // the button is its reason, the spinner in the button), a second tap sends nothing and Back is held.
  useBackHandler(busy, () => {});

  async function submit(event) {
    event.preventDefault();
    if (!ready || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const shopId = getShopState().shopId;
      const { localOwnerActorId } = await getMeta();
      const reply = await registerShop({ name: name.trim(), userId: localOwnerActorId, shopId, shopName, phone, pin, country: country.code });
      setPin("");
      setAgain("");
      holdRecoveryCode(reply.recoveryCode);
      void startShopSync(shopId).run("signIn");
      onNavigate("RecoveryCode");
    } catch (error) {
      setFailure(authFailure(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  return (
    <AuthPage title={t("auth.connectTitle")} onBack={() => { if (!submitting.current) onBack(); }}>
      <IntroTile before={t("auth.connectIntroBefore")} strong={t("auth.connectIntroStrong")} after={t("auth.connectIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <div className="flex flex-col gap-1.5">
          <span id="connect-shop-label" className="text-[17px] font-name text-[#334155]">{t("auth.shop")}</span>
          <div role="group" aria-labelledby="connect-shop-label" data-connect-shop="" className={`${SOFT_TILE} flex min-h-14 min-w-0 items-center justify-between gap-3 px-4 py-2`}>
            <span className="min-w-0 truncate text-[19px] font-name text-[#0F172A]">{shopName}</span>
            <span className="shrink-0 text-[17px] text-[#475569]">{country.name}</span>
          </div>
        </div>
        <AuthTextField label={t("auth.yourName")} value={name} onChange={change(setName)} fieldType="personName" inputProps={{ autoCapitalize: "words", maxLength: 100, ...fieldErrorProps(refusedField(failure, "name"), "connect-error") }} />
        <AuthPhoneField label={t("auth.yourPhone")} value={phone} onChange={change(setPhone)} check={phoneCheck} errorId={refusedField(failure, "phone") ? "connect-error" : undefined} />
        <PinField label={t("auth.choosePin")} value={pin} onChange={change(setPin)} ariaInvalid={refusedField(failure, "pin")} describedBy={refusedField(failure, "pin") ? "connect-error" : undefined} />
        <PinField label={t("auth.choosePinAgain")} value={again} onChange={change(setAgain)} />
        {pinsDiffer(pin, again) && <FieldHint>{t("auth.pinsDoNotMatch")}</FieldHint>}
        <AuthFailureLine failure={failure} id="connect-error" refused="auth.refused.connect" onSignIn={() => onNavigate("SignIn", { phone })} />
        {busy && <FieldHint id="connect-reason">{t("auth.reconnecting")}</FieldHint>}
        <PosPrimaryButton type="submit" disabled={!ready || busy} aria-describedby={busy ? "connect-reason" : undefined}>
          {busy && <LoaderCircle aria-hidden="true" size={18} className="shrink-0 motion-safe:animate-spin" />}
          {t("auth.connect")}
        </PosPrimaryButton>
      </form>
    </AuthPage>
  );
}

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
        {disabledReason && <FieldHint id="reconnect-reason">{t(disabledReason)}</FieldHint>}
        <PosPrimaryButton type="submit" disabled={Boolean(disabledReason)} aria-describedby={disabledReason ? "reconnect-reason" : undefined}>
          {busy && <LoaderCircle aria-hidden="true" size={18} className="shrink-0 motion-safe:animate-spin" />}
          {t("auth.reconnectTitle")}
        </PosPrimaryButton>
      </form>
      <AuthHelper>{t("auth.reconnectSelling")}</AuthHelper>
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

  return (
    <AuthPage title={t("auth.recoveryTitle")}>
      <IntroTile strong={t("auth.recoveryIntroStrong")} after={t("auth.recoveryIntroAfter")} />
      {notSignedIn && <AuthErrorLine id="recovery-not-signed-in">{t("auth.recoveredPhoneUsedByOther")}</AuthErrorLine>}
      <p data-recovery-code="" className={`${SOFT_TILE} px-4 py-5 text-center font-mono text-[30px] font-amount-big tracking-[0.12em] text-[#0F172A] break-all`}>{code}</p>
      <CopyReceiptButton look="other" onClick={() => void copy()} copied={copied} label={t("auth.copyCode")} />
      {copyFailed && <p role="status" data-copy-failed="" className="text-[15px] font-body text-[#475569]">{t("auth.copyCodeFailed")}</p>}
      <label data-written-row="" className="flex min-h-12 cursor-pointer items-center gap-3 text-[18px] font-name text-[#0F172A]">
        <input data-field-exempt="checkbox" type="checkbox" checked={written} onChange={(event) => setWritten(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-ring ${written ? "border-primary-alt bg-primary-alt text-on-primary" : "border-[#0F172A] bg-white"}`}>
          {written && <Check size={24} strokeWidth={3} />}
        </span>
        {t("auth.writtenDown")}
      </label>
      <PosPrimaryButton type="button" disabled={!written} onClick={done}>{t("credit.done")}</PosPrimaryButton>
      <AuthHelper>{t("auth.lostBoth")}</AuthHelper>
    </AuthPage>
  );
}

// Settings > New recovery code: the PIN first, then new-recovery-code, then 76.
export function NewRecoveryCodeAsk({ onCancel, onNavigate }) {
  const [pin, setPin] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!isFullPin(pin) || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const reply = await newRecoveryCode({ pin });
      setPin("");
      holdRecoveryCode(reply.recoveryCode);
      onNavigate("RecoveryCode");
    } catch (error) {
      setFailure(authFailure(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }} data-new-code-ask=""className="flex flex-col gap-3" autoComplete="off">
      <PinField label={t("auth.yourPin")} value={pin} onChange={(value) => { setPin(value); setFailure(null); }} invalid={failure?.kind === "wrong"} ariaInvalid={failure?.kind === "wrong" || refusedField(failure, "pin")} describedBy={failure?.kind === "wrong" || refusedField(failure, "pin") ? "new-code-error" : undefined} autoFocus />
      <AuthFailureLine failure={failure} id="new-code-error" refused="auth.refused.newCode" />
      <div className="flex flex-col gap-2">
        <PosSecondaryButton type="submit" disabled={!isFullPin(pin) || busy} className="w-full">{t("auth.newRecoveryCode")}</PosSecondaryButton>
        <LeaveButton onClick={onCancel}>{t("backup.cancel")}</LeaveButton>
      </div>
    </form>
  );
}
