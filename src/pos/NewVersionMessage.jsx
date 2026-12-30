// "A new version is ready." under the title of Home (22) and of the Home of the owner who may only look
// (rules_global.new_version_message; picture owner-6). A file of its own, fetched after the first screen (main.jsx).
import { useEffect, useRef, useSyncExternalStore } from "react";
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
  if (!ready || somethingUnfinished(state, draft)) return null;
  const mayReload = () => homeOpen.current && !somethingUnfinished(shown.current);
  return (
    <section data-new-version="" className={`flex min-w-0 rounded-[20px] border border-light-selection bg-light-avatar text-[#0F172A] ${wide ? "items-center justify-between gap-4 px-5 py-3" : "flex-col gap-2.5 p-3.5"}`}>
      <p role="status" className="flex min-w-0 items-center gap-3 text-[17px] font-name">
        <RefreshCw size={24} aria-hidden="true" className="shrink-0 text-primary" />
        {t("newVersion.ready")}
      </p>
      <PosPrimaryButton type="button" aria-disabled={updating || undefined} onClick={() => void version.update(mayReload)} className={wide ? "max-w-60 shrink-0" : ""}>{t("newVersion.update")}</PosPrimaryButton>
    </section>
  );
}
