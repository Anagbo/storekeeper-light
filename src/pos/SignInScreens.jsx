import { useState } from "react";
import { authErrorKind, changePin, getAuthState, login, recoverOwnerPin } from "../sync/auth.js";
import { afterSignIn, holdRecoveryCode } from "../sync/signInFlow.js";
import { AuthErrorLine, AuthHelper, AuthNotice, AuthPage, AuthPhoneField, AuthTextField, IntroTile, useAuthPhone } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin } from "./PinField.jsx";
import { PosPrimaryButton } from "./PosComponents.jsx";

// Sign-in screens 74, 77 and 78 (sign-in mock, 30 Nov 2026), wired to src/sync/auth.js. One solid
// green button each. Errors (authErrorKind): wrong PIN, unknown number and locked are one red line
// (the PIN boxes outlined red); a failure with no answer is the amber notice; the form stays. The
// PINs live only in this screen's state. A message goes as soon as a field changes (form_errors).

const RED_LINE_KINDS = new Set(["wrongPhoneOrPin"]);

// "wrong" (the red line) or "offline" (the amber notice) for a failure.
export function signInFailure(error) {
  return RED_LINE_KINDS.has(authErrorKind(error)) ? "wrong" : "offline";
}

// The recovery code as XXXX-XXXX-XXXX while typing: dashes, spaces and case do not matter.
export function formatRecoveryCode(value) {
  const plain = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  return plain.match(/.{1,4}/g)?.join("-") ?? "";
}

export function isFullRecoveryCode(value) {
  return formatRecoveryCode(value).replace(/-/g, "").length === 12;
}

function FailureLine({ failure, id }) {
  if (failure === "wrong") return <AuthErrorLine id={id}>{t("auth.wrongPhoneOrPin")}</AuthErrorLine>;
  if (failure === "offline") return <AuthNotice>{t("auth.offline")}</AuthNotice>;
  return null;
}

// A Forgot your PIN? style text link: 48px target, green, no fill.
function TextLink({ children, ...props }) {
  return <button type="button" {...props} className="mx-auto flex min-h-12 items-center justify-center rounded-lg px-3 text-[18px] font-bold text-[#03543F] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800">{children}</button>;
}

// 74 Sign in. onBack only when opened from the header chip, Settings or 21. onSignedIn: the sign-in is
// done here (the app leaves the flow); onNavigate opens 77 or 78.
export function SignIn({ params = {}, onBack, onNavigate, onSignedIn }) {
  const [phone, setPhone] = useState(params.phone ?? getAuthState().phone ?? "");
  const [pin, setPin] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const phoneCheck = useAuthPhone(phone);
  const ready = phoneCheck.ready && isFullPin(pin);

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const reply = await login({ phone, pin });
      setPin("");
      const result = await afterSignIn(reply);
      if (!result.opened) onSignedIn?.();
    } catch (error) {
      if (authErrorKind(error) === "pinChangeRequired") {
        setPin("");
        onNavigate("ChoosePin", { phone });
        return;
      }
      setFailure(signInFailure(error));
    } finally {
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  return (
    <AuthPage title={t("auth.signInTitle")} onBack={onBack}>
      <IntroTile strong={t("auth.signInIntroStrong")} after={t("auth.signInIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <AuthPhoneField label={t("auth.yourPhone")} value={phone} onChange={change(setPhone)} check={phoneCheck} />
        <PinField label={t("auth.yourPin")} value={pin} onChange={change(setPin)} invalid={failure === "wrong"} describedBy={failure === "wrong" ? "sign-in-error" : undefined} />
        <FailureLine failure={failure} id="sign-in-error" />
        <PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.signIn")}</PosPrimaryButton>
      </form>
      <TextLink onClick={() => onNavigate("ForgotPin", { phone })}>{t("auth.forgotPin")}</TextLink>
      <AuthHelper>{t("auth.noInternetHelper")}</AuthHelper>
    </AuthPage>
  );
}

// 77 Forgot your PIN (owner only). On success a new recovery code is shown (76).
export function ForgotPin({ params = {}, onBack, onNavigate }) {
  const [phone, setPhone] = useState(params.phone ?? getAuthState().phone ?? "");
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const phoneCheck = useAuthPhone(phone);
  const ready = phoneCheck.ready && isFullRecoveryCode(code) && isFullPin(pin) && pin === again;

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const reply = await recoverOwnerPin({ phone, recoveryCode: formatRecoveryCode(code), newPin: pin });
      setPin("");
      setAgain("");
      setCode("");
      holdRecoveryCode(reply.recoveryCode);
      const result = await afterSignIn(reply, { next: "RecoveryCode" });
      if (!result.opened) onNavigate("RecoveryCode");
    } catch (error) {
      setFailure(signInFailure(error));
    } finally {
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  return (
    <AuthPage title={t("auth.forgotTitle")} onBack={onBack}>
      <IntroTile before={t("auth.forgotIntroBefore")} strong={t("auth.forgotIntroStrong")} after={t("auth.forgotIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <AuthPhoneField label={t("auth.yourPhone")} value={phone} onChange={change(setPhone)} check={phoneCheck} />
        <AuthTextField
          label={t("auth.recoveryCode")}
          value={code}
          onChange={(value) => { setCode(formatRecoveryCode(value)); setFailure(null); }}
          inputProps={{ autoCapitalize: "characters", spellCheck: false, "data-lpignore": "true", "data-1p-ignore": "", maxLength: 14, placeholder: t("placeholder.recoveryCode") }}
        />
        <PinField label={t("auth.newPin")} value={pin} onChange={change(setPin)} />
        <PinField label={t("auth.newPinAgain")} value={again} onChange={change(setAgain)} />
        <FailureLine failure={failure} id="forgot-pin-error" />
        <PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.setNewPin")}</PosPrimaryButton>
      </form>
    </AuthPage>
  );
}

// 78 Choose your own PIN: right after a sign-in answered "PIN change required". No Back.
export function ChoosePin({ params = {}, onSignedIn }) {
  const phone = params.phone ?? getAuthState().phone ?? "";
  const [temporary, setTemporary] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const ready = isFullPin(temporary) && isFullPin(pin) && pin === again && pin !== temporary;

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const reply = await changePin({ phone, pin: temporary, newPin: pin });
      setTemporary("");
      setPin("");
      setAgain("");
      const result = await afterSignIn(reply);
      if (!result.opened) onSignedIn?.();
    } catch (error) {
      setFailure(signInFailure(error));
    } finally {
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  return (
    <AuthPage title={t("auth.choosePinTitle")}>
      <IntroTile before={t("auth.choosePinIntroBefore")} strong={t("auth.choosePinIntroStrong")} after={t("auth.choosePinIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <PinField label={t("auth.temporaryPin")} value={temporary} onChange={change(setTemporary)} invalid={failure === "wrong"} describedBy={failure === "wrong" ? "choose-pin-error" : undefined} />
        <PinField label={t("auth.newPin")} value={pin} onChange={change(setPin)} />
        <PinField label={t("auth.newPinAgain")} value={again} onChange={change(setAgain)} />
        <FailureLine failure={failure} id="choose-pin-error" />
        <PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.saveMyPin")}</PosPrimaryButton>
      </form>
      <AuthHelper>{t("auth.choosePinNote")}</AuthHelper>
    </AuthPage>
  );
}
