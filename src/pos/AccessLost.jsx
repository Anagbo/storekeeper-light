import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { countUnsentSales, withShopDatabase } from "../db/shops.js";
import { clearAccessLost, getAccessLost, loadAccessLost, subscribeAccessLost } from "../sync/accessLost.js";
import { continueInNewShop, signOutAfterAccessLost, tryAgainAccess } from "../sync/accessLostActions.js";
import { getAuthState } from "../sync/auth.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { StandaloneLayout } from "./layout.js";
import { PosActionBar, PosPrimaryButton, PosSecondaryButton, TaskColumnContext, TaskPanel } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { gotNoAnswer, reachProblem } from "./serverReach.js";
import { SOFT_TILE } from "./softTile.js";
import { POS_THEME } from "./theme.js";
import { useOnline } from "./useOnline.js";

// Wiring 92 You were removed / moved (AccessLost, approved 6 Dec 2026). A full-screen state with no
// menu, drawn by PosApp over everything while src/sync/accessLost.js holds one (it survives a reload).
// Three variants:
//   removed_from_shop and device_revoked: title, line, the unsent note, Try again (primary) and Sign out
//   (outlined);
//   moved_shop: title, line, the unsent note for the old shop, Continue in {shop} (primary) and Try
//   again (outlined: one primary action per screen). No Sign out.
// The unsent sales are never wiped: the note says how many stay on this phone. Wide changes the
// layout only (the white 640px panel with its action bar, wide_v2 D).

const nothing = () => {};

// The kept state (null when none), read once per app start.
export function useAccessLost() {
  const state = useSyncExternalStore(subscribeAccessLost, getAccessLost, getAccessLost);
  useEffect(() => { void loadAccessLost(); }, []);
  return state;
}

// Pure: the title, the line and the unsent note of a state, in the approved words.
export function accessLostTexts(lost, unsent = 0) {
  const shop = lost.shopName || t("accessLost.thisShop");
  if (lost.reason === "moved_shop") {
    const newShop = lost.toShopName || t("accessLost.anotherShop");
    return {
      title: t("accessLost.movedTitle", { newShop }),
      line: t("accessLost.movedLine"),
      note: unsent > 0 ? (unsent === 1 ? t("accessLost.movedUnsentOne", { oldShop: shop }) : t("accessLost.movedUnsent", { count: unsent, oldShop: shop })) : "",
      newShop
    };
  }
  const note = unsent > 0 ? (unsent === 1 ? t("accessLost.unsentOne") : t("accessLost.unsent", { count: unsent })) : "";
  if (lost.reason === "device_revoked") return { title: t("accessLost.revokedTitle"), line: t("accessLost.revokedLine", { shop }), note };
  return { title: t("accessLost.removedTitle", { shop }), line: t("accessLost.removedLine"), note };
}

// The sales of the lost shop not sent yet (held on this phone).
function useUnsentCount(shopId) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    withShopDatabase(shopId, countUnsentSales)
      .then((value) => { if (live) setCount(value); })
      .catch(() => { if (live) setCount(0); });
    return () => { live = false; };
  }, [shopId]);
  return count;
}

// onSignIn(phone): the access-lost state is gone and the person goes to Sign in (74).
export function AccessLostScreen({ lost, onSignIn = nothing, tryAgain = tryAgainAccess, signOut = signOutAfterAccessLost, continueIn = continueInNewShop }) {
  const online = useOnline();
  const unsent = useUnsentCount(lost.shopId);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState("");
  const headingRef = useRef(null);
  // The phone back does nothing: the person chooses one of the buttons.
  useBackHandler(true, nothing);
  useEffect(() => { headingRef.current?.focus?.(); }, [lost.reason]);
  const moved = lost.reason === "moved_shop";
  const { title, line, note, newShop } = accessLostTexts(lost, unsent);

  const noAnswerText = () => (reachProblem(online, true) === "offline" ? t("accessLost.offline") : t("server.unreachable"));

  async function onTryAgain() {
    if (busy) return;
    setBusy("tryAgain");
    setMessage("");
    try {
      const outcome = await tryAgain();
      if (outcome === "signIn") {
        // Only a sign-in can ask again (no PIN is kept): the screen goes, the records stay held.
        await clearAccessLost();
        onSignIn(getAuthState().phone ?? "");
      } else if (outcome === "noAnswer") setMessage(noAnswerText());
      else if (outcome === "still") setMessage(t("accessLost.still"));
    } catch (error) {
      setMessage(gotNoAnswer(error) ? noAnswerText() : t("accessLost.still"));
    } finally {
      setBusy(null);
    }
  }

  async function onSignOut() {
    if (busy) return;
    setBusy("signOut");
    setMessage("");
    const phone = getAuthState().phone ?? "";
    try {
      await signOut();
      onSignIn(phone);
    } finally {
      setBusy(null);
    }
  }

  async function onContinue() {
    if (busy) return;
    setBusy("continue");
    setMessage("");
    try {
      // On success the new shop opens on Home (the app remounts) and this screen is gone.
      await continueIn();
    } catch (error) {
      console.warn("Could not open the new shop.", error?.message);
      setMessage(gotNoAnswer(error) ? noAnswerText() : t("accessLost.continueFailed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <StandaloneLayout>
      {(layout) => {
        const wide = layout.wide;
        const tryAgainLabel = busy === "tryAgain" ? t("accessLost.checking") : t("accessLost.tryAgain");
        const primary = moved ? (
          <PosPrimaryButton type="button" data-access-lost-continue="" disabled={Boolean(busy)} aria-describedby={message ? "access-lost-message" : undefined} onClick={() => void onContinue()}>
            {busy === "continue" ? t("accessLost.opening", { shop: newShop }) : t("accessLost.continueIn", { shop: newShop })}
          </PosPrimaryButton>
        ) : (
          <PosPrimaryButton type="button" data-access-lost-try-again="" disabled={Boolean(busy)} aria-describedby={message ? "access-lost-message" : undefined} onClick={() => void onTryAgain()}>
            {tryAgainLabel}
          </PosPrimaryButton>
        );
        const secondary = moved ? (
          <PosSecondaryButton type="button" data-access-lost-try-again="" disabled={Boolean(busy)} onClick={() => void onTryAgain()} className="min-h-12 w-full">
            {tryAgainLabel}
          </PosSecondaryButton>
        ) : (
          <PosSecondaryButton type="button" data-access-lost-sign-out="" disabled={Boolean(busy)} onClick={() => void onSignOut()} className="min-h-12 w-full">
            {busy === "signOut" ? t("accessLost.signingOut") : t("accessLost.signOut")}
          </PosSecondaryButton>
        );
        const words = (
          <>
            <ScreenHeader title={title} wide={wide} atLeft titleProps={{ id: "access-lost-title", ref: headingRef, tabIndex: -1 }} />
            <p data-access-lost-line="" className="text-[17px] font-body text-[#0F172A]">{line}</p>
            {note && <p data-access-lost-unsent={unsent} className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#0F172A]`}>{note}</p>}
            {/* Why the last button did not finish; the buttons wait (with their own label) while one runs. */}
            {/* Two lines are always kept for it, so the buttons never move when it appears. */}
            <div data-access-lost-slot="" className="min-h-[52px] leading-[26px]">
              {message && <p id="access-lost-message" role="status" data-access-lost-message="" className="text-[17px] font-body leading-[26px] text-[#0F172A]">{message}</p>}
            </div>
          </>
        );
        return (
          <main
            data-access-lost={lost.reason}
            data-layout={layout.mode}
            aria-labelledby="access-lost-title"
            className="pos-app fixed inset-0 z-[70] overflow-y-auto text-[#0F172A]"
            style={POS_THEME.cssVariables}
          >
            {wide ? (
              // The task column's panel and action bar (rules_global.wide_v2 D), in the middle of the window.
              <TaskColumnContext.Provider value={layout.mode}>
                <div className="flex min-h-full flex-col justify-center px-8 py-12">
                  <TaskPanel className="gap-4">
                    {words}
                    <PosActionBar secondary={secondary}>{primary}</PosActionBar>
                  </TaskPanel>
                </div>
              </TaskColumnContext.Provider>
            ) : (
              <div className="safe-bottom mx-auto flex min-h-full w-full max-w-md flex-col gap-4 px-6 py-10">
                {words}
                <div className="mt-2 flex flex-col gap-3">
                  {primary}
                  {secondary}
                </div>
              </div>
            )}
          </main>
        );
      }}
    </StandaloneLayout>
  );
}

// PosApp: the screen while a state is kept, else nothing.
export default function AccessLost({ onSignIn = nothing }) {
  const lost = useAccessLost();
  if (!lost) return null;
  return <AccessLostScreen key={`${lost.reason}:${lost.shopId}`} lost={lost} onSignIn={onSignIn} />;
}
