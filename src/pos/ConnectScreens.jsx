import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { getMeta } from "../db/meta.js";
import { currentShopCountry, getShopState } from "../db/shopState.js";
import { currentShopName } from "../db/shops.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { dropPendingUnlinks, newRecoveryCode, registerShop } from "../sync/auth.js";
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
  const phoneCheck = useAuthPhone(phone);
  const ready = Boolean(name.trim()) && phoneCheck.ready && isFullPin(pin) && pin === again;

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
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
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  return (
    <AuthPage title={t("auth.connectTitle")} onBack={onBack}>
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
        <PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.connect")}</PosPrimaryButton>
      </form>
    </AuthPage>
  );
}

// 76. Shown once: Copy code, the tick row, Done (off until ticked). No Back, and the phone's back does
// nothing here, so the code cannot be skipped by accident. After Done the code is kept nowhere.
// notSignedIn (A6): a recovery refused because this phone belongs to someone else. The PIN and the
// code are new on the server, the person is not signed in here: the line says so, the code is dropped
// when the screen goes, and Done (onDone) leads to Sign in.
export function RecoveryCode({ onDone, notSignedIn = false, clipboard = globalThis.navigator?.clipboard }) {
  const [code] = useState(() => heldRecoveryCode());
  const [written, setWritten] = useState(false);
  // UI polish 3: "Copied" for two seconds, the same flag as Copy receipt. A failed copy keeps the label
  // and shows nothing else; the code is never logged.
  const [copied, showCopied] = useCopiedFlag();
  useBackHandler(true, () => {});
  // A6: a refused 77 also stops retrying its unlink when this screen closes.
  useEffect(() => (notSignedIn ? () => { dropRecoveryCode(); dropPendingUnlinks(); } : undefined), [notSignedIn]);

  async function copy() {
    if (!clipboard?.writeText) return;
    try {
      await clipboard.writeText(code);
      showCopied();
    } catch {
      // Not copied: the label stays Copy code.
    }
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
      <label data-written-row="" className="flex min-h-12 cursor-pointer items-center gap-3 text-[18px] font-name text-[#0F172A]">
        <input data-field-exempt="checkbox" type="checkbox" checked={written} onChange={(event) => setWritten(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-emerald-800 ${written ? "border-[#03543F] bg-[#03543F] text-white" : "border-[#0F172A] bg-white"}`}>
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
      <div className="flex flex-wrap gap-2">
        <PosSecondaryButton type="submit" disabled={!isFullPin(pin) || busy} className="min-w-0 max-w-60 flex-1">{t("auth.newRecoveryCode")}</PosSecondaryButton>
        <LeaveButton onClick={onCancel} className="min-w-0 max-w-60 flex-1">{t("backup.cancel")}</LeaveButton>
      </div>
    </form>
  );
}
