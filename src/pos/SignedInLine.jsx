import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { getAuthState } from "../sync/auth.js";
import { pendingNotice, subscribeNotice, takeNotice } from "../sync/signInNotice.js";
import { posText as t } from "./startTexts.js";

// Wiring 22 "Signed-in confirmation": a green-tick line over the top of whatever screen the person lands
// on, for SIGNED_IN_MS, then gone. It lies over the page (taps go through), so nothing moves when it comes
// or goes, and it is above the page's own notices. With reduced motion there is no fade (styles.css).
export const SIGNED_IN_MS = 3000;
// The length of .pos-notice-fade, which ends as the line is removed.
const FADE_MS = 600;

function textFor(kind) {
  const auth = getAuthState();
  if (kind === "out") return auth.state === "signedIn" ? "" : t("home.signedOut");
  if (auth.state !== "signedIn") return "";
  const name = displayName(auth.name);
  return name ? t("home.signedInAs", { name }) : t("home.signedIn");
}

// ready: the app can show a screen. onSignInScreen: the person has not landed yet (74, 78 and the other
// sign-in screens), so a sign-in waits. A sign-out has landed wherever the person is: the same line says
// "Signed out."
export default function SignedInLine({ wide = false, ready = true, onSignInScreen = false }) {
  const pending = useSyncExternalStore(subscribeNotice, pendingNotice);
  const due = ready && (pending === "out" || (pending === "in" && !onSignInScreen));
  // null: the live region is up and still empty, so the text that follows is announced.
  const [shown, setShown] = useState(null);
  const count = useRef(0);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!due) return;
    takeNotice();
    const text = textFor(pending);
    count.current += 1;
    setShown(text ? { text, key: count.current } : null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(null), SIGNED_IN_MS);
  }, [due, pending]);
  if (!due && !shown) return null;
  return (
    <div role="status" aria-live="polite" data-signed-in-line="" className={`pointer-events-none absolute z-20 flex ${wide ? "right-8 top-6 max-w-[560px] justify-end" : "left-4 right-4 top-3.5 sm:left-6 sm:right-6"}`}>
      {shown && (
        <p key={shown.key} className="pos-notice-fade flex w-full min-w-0 items-center gap-2 rounded-[14px] border-2 border-edge-strong bg-white px-4 py-3 text-[17px] font-button text-status-green-900" style={{ animationDelay: `${SIGNED_IN_MS - FADE_MS}ms` }}>
          <Check size={22} aria-hidden="true" className="shrink-0 text-status-green-700" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{shown.text}</span>
        </p>
      )}
    </div>
  );
}
