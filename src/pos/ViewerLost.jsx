import { useEffect, useRef } from "react";
import { Lock } from "lucide-react";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { supportWhatsAppNumber } from "../lib/supportContact.js";
import { clearAccessLost } from "../sync/accessLost.js";
import { getAuthState } from "../sync/auth.js";
import { useBackHandler } from "./browserBack.js";
import { StandaloneLayout } from "./layout.js";
import { accountFirstName } from "./MenuAccount.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { POS_THEME } from "./theme.js";
import { posText as t } from "./viewerLostTexts.js";

// Wiring 92 for the owner who may only look (picture owner-5-removed): the owner removed him or blocked this phone. Who
// did it and when, support and Sign in; no menu, and the phone's Back does nothing. His shops are gone from this phone
// already (src/sync/viewerLost.js), so there is nothing to try again.

const nothing = () => {};

// Pure: the words. Without a name or a time that sentence and the person to talk to are left out.
export function viewerLostTexts({ reason, byName, byAt }) {
  const known = Boolean(byName && byAt);
  return {
    title: t("viewerLost.title"),
    line: known ? t(reason === "device_revoked" ? "viewerLost.blocked" : "viewerLost.removed", { owner: byName, date: formatDate(byAt), time: formatTime(byAt) }) : "",
    help: known ? t("viewerLost.talkToOwner", { owner: accountFirstName(byName) }) : t("viewerLost.talkToSupport")
  };
}

export function ViewerLost({ lost, onSignIn = nothing, supportNumber = supportWhatsAppNumber(), share = openWhatsApp }) {
  const headingRef = useRef(null);
  useBackHandler(true, nothing);
  useEffect(() => { headingRef.current?.focus?.(); }, []);
  // Closed before everything of his was off this phone: it goes on here.
  useEffect(() => { import("../sync/viewerLost.js").then(({ finishViewerLost }) => finishViewerLost(lost)).catch(nothing); }, [lost]);
  const { title, line, help } = viewerLostTexts(lost);

  async function signIn() {
    const phone = getAuthState().phone ?? "";
    await clearAccessLost();
    onSignIn(phone);
  }

  // Contact support is there only when a number is set, as everywhere; then it is the main one.
  const SignInButton = supportNumber ? PosSecondaryButton : PosPrimaryButton;
  return (
    <StandaloneLayout>
      {(layout) => (
        <main
          data-access-lost={lost.reason}
          data-viewer-lost=""
          data-layout={layout.mode}
          aria-labelledby="access-lost-title"
          className="pos-app fixed inset-0 z-[70] overflow-y-auto bg-white text-[#0F172A]"
          style={POS_THEME.cssVariables}
        >
          {!layout.wide && <p className="border-b border-edge px-4 py-3 text-xl font-button">{t("viewerLost.brand")}</p>}
          <div className="safe-bottom mx-auto flex w-full max-w-xl flex-col items-center gap-3 px-4 pb-8 pt-20 text-center">
            <span aria-hidden="true" className="mb-2 grid h-[72px] w-[72px] place-items-center rounded-full bg-light text-on-light"><Lock size={28} strokeWidth={2.2} /></span>
            <ScreenHeader title={title} wide={layout.wide} titleProps={{ id: "access-lost-title", ref: headingRef, tabIndex: -1 }} />
            {line && <p data-viewer-lost-line="" className="max-w-full text-[17px] font-body [overflow-wrap:anywhere]">{line}</p>}
            <p data-viewer-lost-help="" className="max-w-full text-[17px] font-body text-[#475569] [overflow-wrap:anywhere]">{help}</p>
            <div className={layout.wide ? "mt-3 flex justify-center gap-4 [&>*]:w-56" : "mt-3 flex w-full flex-col gap-3"}>
              {supportNumber && (
                <PosPrimaryButton type="button" data-viewer-lost-support="" onClick={() => void share({ text: t("auth.supportText"), phone: supportNumber, anyCountry: true, title: t("auth.contactSupport") })}>
                  {t("auth.contactSupport")}
                </PosPrimaryButton>
              )}
              <SignInButton type="button" data-viewer-lost-sign-in="" className="min-h-14 w-full" onClick={() => void signIn()}>{t("auth.signIn")}</SignInButton>
            </div>
          </div>
        </main>
      )}
    </StandaloneLayout>
  );
}
