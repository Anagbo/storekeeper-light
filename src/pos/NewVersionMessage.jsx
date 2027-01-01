// "A new version is ready." under the title of Home (22) and of the Home of the owner who may only look
// (rules_global.new_version_message; picture owner-6). A file of its own, fetched after the first screen (main.jsx).
// Point 5: once Home has scrolled the card off the screen, one row stands in its place at the top of the page area.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshCw } from "lucide-react";
import { createNewVersion, somethingUnfinished } from "./newVersion.js";
import { PosPrimaryButton } from "./PosComponents.jsx";
import { useSaleDraft } from "./saleDraft.js";
import { addTexts, posText as t } from "./startTexts.js";

addTexts({
  "newVersion.ready": "A new version is ready.",
  "newVersion.update": "Update now"
});

// One for the page, from the moment its service worker works (main.jsx registers it; there is none in development).
const newVersion = createNewVersion();
if (import.meta.env?.PROD) void globalThis.navigator?.serviceWorker?.ready.then(newVersion.start);

// What the row of point 5 is drawn from: null while the card is on the screen or there is no card, else the card's own
// tap. The card and the row are drawn in two places (the row over the page area, PosApp).
let away = null;
const listeners = new Set();
const subscribeAway = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getAway = () => away;
function setAway(next) {
  away = next;
  for (const listener of listeners) listener();
}

// state: the open screens (PosApp's route state). Nothing shows while something is unfinished, and the tap asks again.
export function NewVersionMessage({ state, wide = false, version = newVersion }) {
  const { ready, updating } = useSyncExternalStore(version.subscribe, version.getStatus);
  const draft = useSaleDraft();
  const shown = useRef(state);
  shown.current = state;
  const homeOpen = useRef(false);
  useEffect(() => {
    homeOpen.current = true;
    void version.check();
    return () => { homeOpen.current = false; };
  }, [version]);
  const shows = ready && !somethingUnfinished(state, draft);
  const mayReload = () => homeOpen.current && !somethingUnfinished(shown.current);
  const tap = () => void version.update(mayReload);
  // Has the card left the screen? The page area under the header is what scrolls (PosApp data-page-area).
  const card = useRef(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!shows || !card.current || !globalThis.IntersectionObserver) return undefined;
    const observer = new globalThis.IntersectionObserver((entries) => setGone(!entries.at(-1).isIntersecting), { root: card.current.closest("[data-page-area]") });
    observer.observe(card.current);
    return () => {
      observer.disconnect();
      setGone(false);
    };
  }, [shows]);
  // Leaving Home takes the row away with the card.
  useEffect(() => {
    if (!shows || !gone) return undefined;
    setAway({ tap, updating });
    return () => setAway(null);
  }, [shows, gone, updating]);
  if (!shows) return null;
  return (
    <section ref={card} data-new-version="" className={`flex min-w-0 rounded-[20px] border border-light-selection bg-light-avatar text-[#0F172A] ${wide ? "items-center justify-between gap-4 px-5 py-3" : "flex-col gap-2.5 p-3.5"}`}>
      <p role="status" className="flex min-w-0 items-center gap-3 text-[17px] font-name">
        <RefreshCw size={24} aria-hidden="true" className="shrink-0 text-primary" />
        {t("newVersion.ready")}
      </p>
      <PosPrimaryButton type="button" aria-disabled={updating || undefined} onClick={tap} className={wide ? "max-w-60 shrink-0" : ""}>{t("newVersion.update")}</PosPrimaryButton>
    </section>
  );
}

// Point 5: the row that stays in view, 64px with its padding, directly under the header. Its name is the message.
export function NewVersionRow({ wide = false }) {
  const row = useSyncExternalStore(subscribeAway, getAway);
  if (!row) return null;
  return (
    <div role="group" aria-label={t("newVersion.ready")} data-new-version-row="" className={`absolute inset-x-0 top-0 box-border flex h-16 items-center gap-3 border-b border-light-selection bg-light-avatar text-[#0F172A] ${wide ? "justify-end px-5" : "px-3.5"}`}>
      <RefreshCw size={24} aria-hidden="true" className="shrink-0 text-primary" />
      <PosPrimaryButton type="button" aria-disabled={row.updating || undefined} onClick={row.tap} className={wide ? "max-w-60" : "min-w-0 flex-1"}>{t("newVersion.update")}</PosPrimaryButton>
    </div>
  );
}
