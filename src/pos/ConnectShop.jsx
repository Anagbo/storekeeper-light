// 75 Connect my shop, and the PIN question before Settings > New recovery code: both are opened from a signed-out or
// signed-in Settings (75 from Home too) and load with the Settings screens (lazyScreens.jsx). 76 and 93 are in
// ConnectScreens.jsx: 76 shows a code only once, so its screen is always on the phone already.
import { useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { getMeta } from "../db/meta.js";
import { currentShopCountry, getShopState } from "../db/shopState.js";
import { currentShopName } from "../db/shops.js";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { newRecoveryCode, registerShop } from "../sync/auth.js";
import { authFailure } from "./authFailure.js";
import { startShopSync } from "../sync/engine.js";
import { holdRecoveryCode } from "../sync/signInFlow.js";
import { AuthFailureLine, AuthPage, AuthPhoneField, AuthTextField, FieldHint, IntroTile, refusedField, useAuthPhone } from "./AuthForm.jsx";
import { fieldErrorProps } from "./formErrors.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, pinsDiffer } from "./PinField.jsx";
import { LeaveButton, PosActionBar, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SOFT_TILE } from "./softTile.js";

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
        <PosActionBar>
          <PosPrimaryButton type="submit" disabled={!ready || busy} aria-describedby={busy ? "connect-reason" : undefined}>
            {busy && <LoaderCircle aria-hidden="true" size={18} className="shrink-0 motion-safe:animate-spin" />}
            {t("auth.connect")}
          </PosPrimaryButton>
        </PosActionBar>
      </form>
    </AuthPage>
  );
}

// Settings > New recovery code: the PIN first, then new-recovery-code, then 76.
export function NewRecoveryCodeAsk({ onCancel, onNavigate, wide = false }) {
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
        <PosActionBar pane={wide} secondary={<LeaveButton onClick={onCancel}>{t("backup.cancel")}</LeaveButton>}>
          <PosSecondaryButton type="submit" disabled={!isFullPin(pin) || busy} className="w-full">{t("auth.newRecoveryCode")}</PosSecondaryButton>
        </PosActionBar>
      </div>
    </form>
  );
}
