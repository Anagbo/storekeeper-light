import { Suspense } from "react";
import { posText as t } from "./startTexts.js";
import { PosPage } from "./PosComponents.jsx";
import PosErrorBoundary from "./PosErrorBoundary.jsx";
import { POS_THEME } from "./theme.js";

// A full-screen state, a sheet or a question that PosApp draws over the app and whose file is loaded when it is shown
// (lazyScreens.jsx). One that does not arrive says so over the whole screen, in the words of a screen that does not
// arrive, so nothing below can be used by mistake. covers: the state covers the whole screen (92), so the screen is
// covered from the first moment, with the loading line of every screen; a sheet shows nothing until it is here.
function Cover({ children }) {
  return <div data-late-cover="" className="pos-app fixed inset-0 z-[70] overflow-y-auto text-[#0F172A]" style={POS_THEME.cssVariables}>{children}</div>;
}

export default function LateOverlay({ covers = false, onBack, children }) {
  return (
    <PosErrorBoundary Frame={Cover} onBack={onBack}>
      <Suspense fallback={covers ? <Cover><PosPage><p role="status">{t("app.loadingScreen")}</p></PosPage></Cover> : null}>{children}</Suspense>
    </PosErrorBoundary>
  );
}
