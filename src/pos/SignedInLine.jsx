import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { getAuthState } from "../sync/auth.js";
import { dropJustSignedIn, justSignedIn } from "../sync/signInNotice.js";
import { posText as t } from "./i18n.js";

// Wiring 22 "Signed-in confirmation": a green-tick line over the top of Home for SIGNED_IN_MS, then gone.
// It lies over the page (out of flow, taps go through), so nothing on Home moves when it comes or goes,
// and it is above the other Home notices. With reduced motion there is no fade (styles.css).
export const SIGNED_IN_MS = 3000;
// The length of .pos-notice-fade, which ends as the line is removed.
const FADE_MS = 600;

export function useSignedInLine(wide = false) {
  const [due] = useState(justSignedIn);
  // null: the live region is up and still empty, so the text that follows is announced.
  const [text, setText] = useState(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!due) return undefined;
    dropJustSignedIn();
    const auth = getAuthState();
    if (auth.state !== "signedIn") return undefined;
    const name = displayName(auth.name);
    setText(name ? t("home.signedInAs", { name }) : t("home.signedIn"));
    const timer = setTimeout(() => setDone(true), SIGNED_IN_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!due || done) return null;
  return (
    <div role="status" aria-live="polite" data-signed-in-line="" className={`pointer-events-none absolute z-20 flex ${wide ? "right-8 top-6 max-w-[560px] justify-end" : "left-4 right-4 top-3.5 sm:left-6 sm:right-6"}`}>
      {text && (
        <p className="pos-notice-fade flex w-full min-w-0 items-center gap-2 rounded-[14px] border-2 border-[#CBD5E1] bg-white px-4 py-3 text-[17px] font-button text-emerald-900" style={{ animationDelay: `${SIGNED_IN_MS - FADE_MS}ms` }}>
          <Check size={22} aria-hidden="true" className="shrink-0 text-emerald-700" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
        </p>
      )}
    </div>
  );
}
