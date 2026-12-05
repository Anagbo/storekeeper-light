import LocalRecordsQuestion from "./LocalRecordsQuestion.jsx";
import { LayoutContext, useLayout } from "./layout.js";
import { POS_THEME } from "./theme.js";

// Wiring 90 reload rule: the records question asked at start-up, before any shop is open, so without
// PosApp behind it (App.jsx).
export default function PendingRecordsQuestion() {
  const layout = useLayout();
  return (
    <LayoutContext.Provider value={layout}>
      <main className="pos-app min-h-screen bg-white text-slate-950" style={POS_THEME.cssVariables} data-layout={layout.mode}>
        <LocalRecordsQuestion />
      </main>
    </LayoutContext.Provider>
  );
}
