import { useEffect, useRef, useState } from "react";
import { displayName } from "../lib/displayName.js";
import { getAuthState, logout } from "../sync/auth.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./startTexts.js";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { QUESTION_EDGE } from "./softTile.js";
import { useSellerList } from "./sellingAsHooks.js";
import { useOnline } from "./useOnline.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Wiring 47 (7 Dec 2026): the one question every Sign out entry asks (Settings Account card, the Menu
// block on 23). Stay signed in is the safe default: focused first, and what Escape and the phone's Back
// do. Nothing changes unless Sign out is tapped.
export default function SignOutDialog({ onStay, onSignedOut }) {
  const [name] = useState(() => displayName(getAuthState().name ?? ""));
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const { shared } = useSellerList();
  const stayRef = useRef(null);
  const outRef = useRef(null);
  const wideDialog = useWideDialogs();
  const stay = () => { if (!busy) onStay(); };
  useBackHandler(true, stay);

  // On wide the WideDialog starts focus (Stay, autoFocus) and returns it.
  useEffect(() => {
    if (wideDialog || typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    stayRef.current?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  async function signOut() {
    setBusy(true);
    try {
      await logout();
    } catch {
      console.warn("The server could not be told about the sign-out; this phone is signed out.");
    }
    onSignedOut?.();
  }

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      stay();
    } else if (event.key === "Tab") {
      event.preventDefault();
      const onStayButton = typeof document !== "undefined" && document.activeElement === stayRef.current;
      (onStayButton ? outRef : stayRef).current?.focus();
    }
  }

  const body = (
    <>
      <CardTitle as="h2" id="sign-out-title" className="[overflow-wrap:anywhere]">
        {name ? t("signOut.title", { name }) : t("signOut.titleNoName")}
      </CardTitle>
      <div id="sign-out-text" className="flex flex-col gap-2 text-[17px] font-body text-slate-900">
        <p>{t("signOut.text")}</p>
        {shared && <p data-sign-out-shared="">{t("signOut.shared")}</p>}
        {!online && <p data-sign-out-offline="">{t("signOut.offline")}</p>}
      </div>
      <PosPrimaryButton ref={stayRef} type="button" autoFocus disabled={busy} onClick={onStay}>{t("signOut.stay")}</PosPrimaryButton>
      <PosSecondaryButton ref={outRef} type="button" data-sign-out-confirm="" disabled={busy} onClick={() => void signOut()}>{t("settings.signOut")}</PosSecondaryButton>
    </>
  );
  if (wideDialog) {
    return (
      <WideDialog role="alertdialog" labelledBy="sign-out-title" describedBy="sign-out-text" onClose={stay}>
        <div className="flex min-w-0 flex-col gap-3">{body}</div>
      </WideDialog>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 sm:items-center">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sign-out-title"
        aria-describedby="sign-out-text"
        data-sign-out-dialog=""
        onKeyDown={handleKeyDown}
        className={`safe-bottom flex w-full min-w-0 max-w-md flex-col gap-3 ${QUESTION_EDGE} bg-white p-5 shadow-2xl`}
      >
        {body}
      </section>
    </div>
  );
}
