import { useEffect, useRef, useState } from "react";
import { useBackHandler } from "./browserBack.js";
import { authErrorKind, changePin, dropPendingUnlinks, getAuthState, login, logout, PHONE_USED_BY_OTHER, recoverOwnerPin } from "../sync/auth.js";
import { authFailure } from "./authFailure.js";
import { accessLostReason, noteAccessLost } from "../sync/accessLost.js";
import { isViewerAccount, isViewerSession, ownerChoosesPin, pinChangeRoleParams } from "../sync/role.js";
import { afterSignIn, dropTemporaryPin, heldTemporaryPin, holdRecoveryCode, holdTemporaryPin } from "../sync/signInFlow.js";
import { dropJustSignedIn, noteJustSignedIn } from "../sync/signInNotice.js";
import { isLocked } from "../sync/ownerLock.js";
import { canReconnect, reconnectOwner } from "../sync/reconnect.js";
import { supportWhatsAppNumber } from "../lib/supportContact.js";
import { forgetOldValuesAfterSignIn } from "../upload/oldValues.js";
import { AuthFailureLine, AuthHelper, AuthPage, AuthPhoneField, FieldHint, IntroTile, SupportLink, TextLink, refusedField, useAuthPhone } from "./AuthForm.jsx";
import IphoneHint from "./IphoneHint.jsx";
import RecoveryCodeField, { formatRecoveryCode, isFullRecoveryCode } from "./RecoveryCodeField.jsx";
import { posText as t } from "./i18n.js";
import PinField, { isFullPin, pinsDiffer } from "./PinField.jsx";
import { PosActionBar, PosBottomRow, PosPrimaryButton, PosSecondaryButton, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";

// Sign-in screens 74, 77 and 78 (sign-in mock, 30 Nov 2026), wired to src/sync/auth.js. One solid
// green button each. Errors (authFailure.js): no answer is the amber notice; a server refusal is a red
// line (wrong PIN, unknown number and locked are one line, with the PIN boxes outlined red); the form
// stays. The PINs live only in this screen's state (the temporary PIN also in signInFlow.js, in memory,
// on its way to 78). A message goes as soon as a field changes.

// The recovery code field and its format live in RecoveryCodeField.jsx (UI polish 3).
export { formatRecoveryCode, isFullRecoveryCode };

// Wiring 92, for 74, 77 and 78: the server names removed_from_shop (or moved_shop, device_revoked) only
// after a correct PIN or recovery code; a wrong one is invalid_credentials and keeps the usual line. The
// access-lost screen comes up (the screen's own line only if that could not be saved). The caller has
// checked accessLostReason and emptied its secret fields.
function showAccessLost(error, setFailure, phone) {
  return import("../sync/viewerLost.js").then(({ noteLostAtSignIn }) => noteLostAtSignIn(error, phone), () => noteAccessLost(error)).catch(() => setFailure(authFailure(error)));
}

// 74, 77 and 78, once the server said yes: old costs kept for the undo of an upload go first when this person may not
// see costs, whatever the shops do after that.
async function openShopAfterSignIn(reply, options) {
  await forgetOldValuesAfterSignIn();
  // The owner who may only look waits for one shop only.
  if (isViewerSession()) return (await import("../sync/viewerShops.js")).openFirstShop(reply, options);
  return afterSignIn(reply, options);
}

// The number the form starts with: the last sign-in's. Not on a locked phone (rules_global.owner_lock point 4): 74
// opens there from Forgot your PIN?, and whoever holds the phone must not read the owner's number.
const startingPhone = (params) => params.phone ?? (isLocked() ? "" : getAuthState().phone) ?? "";

// 74 Sign in. onBack only when opened from the header chip, Settings or 21. onSignedIn: the sign-in is
// done here (the app leaves the flow); onNavigate opens 77 or 78.
export function SignIn({ params = {}, onBack, onNavigate, onSignedIn }) {
  const [phone, setPhone] = useState(() => startingPhone(params));
  const [pin, setPin] = useState("");
  // Sent back from 78 (params): why, as the failure line or the "sign in again" line.
  const [failure, setFailure] = useState(params.failure ?? null);
  const [again, setAgain] = useState(params.notice === "temporaryPin");
  const [busy, setBusy] = useState(false);
  const edits = useRef(0);
  const phoneCheck = useAuthPhone(phone);
  const ready = phoneCheck.ready && isFullPin(pin);
  useEffect(() => {
    if (params.notice === "temporaryPin") dropTemporaryPin();
    // A6: a refusal shown here (74's own, or 78's) stops retrying its unlink when this screen closes.
    return dropPendingUnlinks;
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    const submittedEdit = edits.current;
    setBusy(true);
    setFailure(null);
    try {
      const reply = await login({ phone, pin });
      setPin("");
      // Wiring 22: Home says who signed in. Noted before the shop opens, which remounts the app.
      noteJustSignedIn();
      const result = await openShopAfterSignIn(reply);
      // Wiring 90: the records question shows over this screen; its answer opens the shop.
      if (!result.opened && !result.question) onSignedIn?.();
    } catch (error) {
      dropJustSignedIn();
      if (authErrorKind(error) === "pinChangeRequired") {
        holdTemporaryPin(pin);
        setPin("");
        // The account's role, for the wording of 78. An older server does not send it.
        onNavigate("ChoosePin", { phone, ...pinChangeRoleParams(error) });
        return;
      }
      if (accessLostReason(error)) {
        setPin("");
        await showAccessLost(error, setFailure, phone);
        return;
      }
      const next = authFailure(error);
      if (next.kind === "wrong") {
        const owner = await reconnectOwner().catch(() => null);
        if (edits.current !== submittedEdit) return;
        setFailure({ ...next, reconnect: canReconnect({ typedPhone: phone, rememberedOwner: owner }) ? owner : null });
      } else {
        setFailure(next);
      }
    } finally {
      setBusy(false);
    }
  }

  const change = (setter) => (value) => {
    edits.current += 1;
    setter(value);
    setFailure(null);
    setAgain(false);
  };
  const wrong = failure?.kind === "wrong";
  const owner = wrong ? failure.reconnect : null;
  const disabledReason = busy ? "auth.signingIn" : !ready ? "auth.signInRequired" : null;
  // The rest of the page is above the main button, which ends the form: in the action bar at the bottom of the panel on
  // wide, in the row pinned to the bottom of the screen on the phone (with the iPhone hint it was below the first screen).
  const wide = Boolean(useTaskColumn());
  const reasonLine = disabledReason && <FieldHint id="sign-in-reason">{t(disabledReason)}</FieldHint>;
  const rest = (
    <>
      <TextLink onClick={() => onNavigate("ForgotPin", { phone })}>{t("auth.forgotPin")}</TextLink>
      <div className="flex flex-col gap-3">
        <AuthHelper>{t("auth.noInternetHelper")}</AuthHelper>
        {owner && (
          <section aria-labelledby="reconnect-offer-title" className="flex flex-col gap-2 border-t border-edge pt-2.5">
            <CardTitle as="h2" id="reconnect-offer-title">{t("auth.reconnectOfferTitle")}</CardTitle>
            <p className="text-[17px] font-body text-[#0F172A]">{t("auth.reconnectOfferBody")}</p>
            <PosActionBar pane={wide}>
              <PosSecondaryButton type="button" className="min-h-12! w-full" onClick={() => onNavigate("ReconnectShop", { owner })}>{t("auth.reconnectTitle")}</PosSecondaryButton>
            </PosActionBar>
          </section>
        )}
      </div>
    </>
  );
  const signInButton = <PosPrimaryButton type="submit" disabled={Boolean(disabledReason)} aria-describedby={disabledReason ? "sign-in-reason" : undefined}>{t("auth.signIn")}</PosPrimaryButton>;
  return (
    <AuthPage title={t("auth.signInTitle")} onBack={onBack} pinned>
      <IphoneHint />
      <IntroTile strong={t("auth.signInIntroStrong")} after={t("auth.signInIntroAfter")} />
      <form onSubmit={submit} className="flex flex-1 flex-col gap-4 max-[359px]:gap-3" autoComplete="off">
        <AuthPhoneField label={t("auth.yourPhone")} value={phone} onChange={change(setPhone)} check={phoneCheck} errorId={refusedField(failure, "phone") ? "sign-in-error" : undefined} />
        <PinField label={t("auth.yourPin")} value={pin} onChange={change(setPin)} invalid={wrong} ariaInvalid={wrong || refusedField(failure, "pin")} describedBy={wrong || refusedField(failure, "pin") ? "sign-in-error" : undefined} />
        {again && <FieldHint>{t("auth.signInAgainTemporary")}</FieldHint>}
        {/* B1: someone removed from the shop gets the same wrong-PIN answer, so the line says what to do. */}
        <AuthFailureLine failure={failure} id="sign-in-error" refused="auth.refused.signIn" wrongNote="auth.removedAskOwner" wrongExtraNote={owner ? undefined : "auth.resetAskOwner"} />
        {rest}
        {wide ? <PosActionBar reason={reasonLine}>{signInButton}</PosActionBar> : <PosBottomRow noBack reason={reasonLine}>{signInButton}</PosBottomRow>}
      </form>
    </AuthPage>
  );
}

// 77 Forgot your PIN (owner only). On success a new recovery code is shown (76). A refused recovery is said
// under the code in its own words, not Sign in's: the lock never stops a correct code (REFUSED RECOVERY LINE).
// Contact support is always under the button, for an owner who lost both the PIN and the code.
export function ForgotPin({ params = {}, onBack, onNavigate, supportNumber = supportWhatsAppNumber(), share }) {
  const [phone, setPhone] = useState(() => startingPhone(params));
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const phoneCheck = useAuthPhone(phone);
  const mismatch = pinsDiffer(pin, again);
  const ready = phoneCheck.ready && isFullRecoveryCode(code) && isFullPin(pin) && pin === again;
  // A short code is said once both PINs are in and match, so not while the code is still being typed.
  const codeShort = code !== "" && !isFullRecoveryCode(code) && isFullPin(pin) && pin === again;

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    let codeHeld = false;
    try {
      const reply = await recoverOwnerPin({ phone, recoveryCode: formatRecoveryCode(code), newPin: pin });
      setPin("");
      setAgain("");
      setCode("");
      holdRecoveryCode(reply.recoveryCode);
      codeHeld = Boolean(reply.recoveryCode);
      const result = await openShopAfterSignIn(reply, { next: "RecoveryCode" });
      if (!result.opened && !result.question) onNavigate("RecoveryCode");
    } catch (error) {
      // The PIN is set and the new code is here, but the shop could not be opened: 76 first, then Sign in.
      if (codeHeld) {
        onNavigate("RecoveryCode", { thenSignIn: true, phone, failure: authFailure(error) });
        return;
      }
      // The server set the new PIN and made a new code, but this phone belongs to someone else: the code
      // is shown on 76 (held in memory only) and the person is not signed in here.
      if (error?.code === PHONE_USED_BY_OTHER && error.recoveryCode) {
        setPin("");
        setAgain("");
        setCode("");
        holdRecoveryCode(error.recoveryCode);
        onNavigate("RecoveryCode", { notSignedIn: true, phone });
        return;
      }
      if (accessLostReason(error)) {
        setPin("");
        setAgain("");
        setCode("");
        await showAccessLost(error, setFailure, phone);
        return;
      }
      setFailure(authFailure(error));
    } finally {
      setBusy(false);
    }
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  const wrong = failure?.kind === "wrong";
  return (
    <AuthPage title={t("auth.forgotTitle")} onBack={onBack}>
      <IntroTile before={t("auth.forgotIntroBefore")} strong={t("auth.forgotIntroStrong")} after={t("auth.forgotIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <AuthPhoneField label={t("auth.yourPhone")} value={phone} onChange={change(setPhone)} check={phoneCheck} errorId={refusedField(failure, "phone") ? "forgot-pin-error" : undefined} />
        <div className="flex flex-col gap-1.5">
          <RecoveryCodeField value={code} onChange={(value) => { setCode(value); setFailure(null); }} invalid={wrong} describedBy={wrong ? "forgot-pin-error" : undefined} />
          {wrong && <AuthFailureLine failure={failure} id="forgot-pin-error" refused="auth.refused.pin" wrong="auth.wrongPhoneOrCode" />}
        </div>
        <PinField label={t("auth.newPin")} value={pin} onChange={change(setPin)} ariaInvalid={refusedField(failure, "pin", "newPin")} describedBy={refusedField(failure, "pin", "newPin") ? "forgot-pin-error" : undefined} />
        <PinField label={t("auth.newPinAgain")} value={again} onChange={change(setAgain)} />
        {mismatch ? <FieldHint>{t("auth.pinsDoNotMatch")}</FieldHint>
          : codeShort && <FieldHint>{t("auth.recoveryCodeShort")}</FieldHint>}
        {/* No support link of its own: the one under Set new PIN is always there. */}
        {!wrong && <AuthFailureLine failure={failure} id="forgot-pin-error" refused="auth.refused.pin" supportNumber={null} />}
        <PosActionBar reason={supportNumber ? <SupportLink supportNumber={supportNumber} share={share} /> : null}>
          <PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.setNewPin")}</PosPrimaryButton>
        </PosActionBar>
      </form>
    </AuthPage>
  );
}

// 78 Choose your own PIN: right after a sign-in answered "PIN change required". The temporary PIN is
// the one just typed on 74 (held in memory); without it (a reload), or when it no longer works, the
// person goes back to Sign in (onSignInAgain). Back, or Sign out when nothing is behind it. Nothing is
// deleted.
export function ChoosePin({ params = {}, onBack, onNavigate, onSignedIn, onSignInAgain }) {
  const phone = params.phone ?? getAuthState().phone ?? "";
  // The wording: an owner's temporary PIN came from support, a salesperson's from the owner (who can reset it,
  // the note). The role of the sign-in's reply; an older server sends none, then what this phone kept of the
  // number; unknown is a salesperson. Read once, so nothing moves while the PIN is being saved.
  const [ownerHere] = useState(() => ownerChoosesPin(params, phone));
  // The owner who may only look: an owner added this person, no shop did (rules_global.view_only_owner).
  const viewerHere = isViewerAccount(params);
  const [temporary, setTemporary] = useState(() => heldTemporaryPin());
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const sameAsTemporary = isFullPin(pin) && pin === temporary;
  const mismatch = pinsDiffer(pin, again);
  const ready = isFullPin(temporary) && isFullPin(pin) && pin === again && !sameAsTemporary;
  // Held while this screen is up, dropped when it goes (Back, the flow's end, anything else).
  useEffect(() => {
    if (!temporary) {
      onSignInAgain?.({ phone, notice: "temporaryPin" });
      return undefined;
    }
    holdTemporaryPin(temporary);
    return dropTemporaryPin;
  }, []);

  function forget() {
    dropTemporaryPin();
    setTemporary("");
  }

  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    let changed = false;
    let codeHeld = false;
    try {
      const reply = await changePin({ phone, pin: temporary, newPin: pin });
      changed = true;
      forget();
      setPin("");
      setAgain("");
      noteJustSignedIn();
      // After a support reset the reply brings an owner a new recovery code, once: 76 shows it, as after 77.
      const next = reply.recoveryCode ? "RecoveryCode" : null;
      if (next) holdRecoveryCode(reply.recoveryCode);
      codeHeld = Boolean(next);
      const result = await openShopAfterSignIn(reply, { next });
      if (!result.opened && !result.question) {
        if (next) onNavigate(next);
        else onSignedIn?.();
      }
    } catch (error) {
      dropJustSignedIn();
      // The PIN is saved and the new code is here, but the shop could not be opened: 76 first, then Sign in.
      if (codeHeld) {
        onNavigate("RecoveryCode", { thenSignIn: true, phone, failure: authFailure(error) });
        return;
      }
      // The server refuses before it saves the PIN, so the temporary PIN stays held while 78 is up.
      if (accessLostReason(error)) {
        setPin("");
        setAgain("");
        await showAccessLost(error, setFailure, phone);
        return;
      }
      const next = authFailure(error);
      // A6: the server saved the new PIN, then this phone turned out to be someone else’s. The temporary
      // PIN is spent: Sign in says the PIN is saved and the person is not signed in here. An owner's new code
      // is shown first, on 76 with that line, as after 77.
      if (next.kind === "phoneUsedByOther") {
        forget();
        if (error.recoveryCode) {
          setPin("");
          setAgain("");
          holdRecoveryCode(error.recoveryCode);
          onNavigate("RecoveryCode", { notSignedIn: true, phone });
          return;
        }
        onSignInAgain?.({ phone, failure: { kind: "pinSavedPhoneUsedByOther" } });
        return;
      }
      // The temporary PIN is spent (changed) or no longer accepted: only a new sign-in helps.
      if (changed || next.kind === "wrong") {
        forget();
        onSignInAgain?.({ phone, failure: next });
        return;
      }
      setFailure(next);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await logout();
    } catch {
      console.warn("The server could not be told about the sign-out; this phone is signed out.");
    }
    onSignedIn?.();
  }

  const change = (setter) => (value) => { setter(value); setFailure(null); };
  const signOutButton = <PosSecondaryButton type="button" disabled={busy} onClick={() => void signOut()} className="shrink-0">{t("settings.signOut")}</PosSecondaryButton>;
  // Wide: the note is above the action bar at the bottom of the panel.
  const wide = Boolean(useTaskColumn());
  // With no Back on the screen the phone's Back does nothing (rules_global.device_back_key point 4).
  useBackHandler(!onBack, () => {});
  const note = ownerHere ? null : <AuthHelper>{t(viewerHere ? "auth.choosePinNoteViewer" : "auth.choosePinNote")}</AuthHelper>;
  return (
    <AuthPage title={t("auth.choosePinTitle")} onBack={onBack ? () => { if (!busy) onBack(); } : undefined} action={onBack ? null : signOutButton}>
      <IntroTile before={t(ownerHere ? "auth.choosePinIntroBeforeOwner" : viewerHere ? "auth.choosePinIntroBeforeViewer" : "auth.choosePinIntroBefore")} strong={t("auth.choosePinIntroStrong")} after={t(viewerHere ? "auth.choosePinIntroAfterViewer" : "auth.choosePinIntroAfter")} />
      <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
        <PinField label={t("auth.newPin")} value={pin} onChange={change(setPin)} ariaInvalid={refusedField(failure, "pin", "newPin")} describedBy={refusedField(failure, "pin", "newPin") ? "choose-pin-error" : undefined} />
        <PinField label={t("auth.newPinAgain")} value={again} onChange={change(setAgain)} />
        {/* One reason at a time, the most useful first: the PINs differ, then the temporary PIN. */}
        {mismatch ? <FieldHint>{t("auth.pinsDoNotMatch")}</FieldHint>
          : sameAsTemporary && <FieldHint>{t("auth.pinSameAsTemporary")}</FieldHint>}
        {busy && <FieldHint>{t("auth.savingPin")}</FieldHint>}
        <AuthFailureLine failure={failure} id="choose-pin-error" refused="auth.refused.pin" fieldKeys={{ newPin: "auth.chooseDifferentPin" }} />
        {wide && note}
        <PosActionBar><PosPrimaryButton type="submit" disabled={!ready || busy}>{t("auth.saveMyPin")}</PosPrimaryButton></PosActionBar>
      </form>
      {!wide && note}
    </AuthPage>
  );
}
