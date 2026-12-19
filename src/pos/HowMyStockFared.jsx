import { posText as t } from "./i18n.js";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { PosBackButton, PosPage } from "./PosComponents.jsx";

// rules_global.analysis_screens point 3: the Stock screen of More details, with How my stock fared at its top.
// Owner only, as More details.
export default function HowMyStockFared({ onBack }) {
  const shown = useClosesForOtherSeller(onBack);
  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("details.stock")}</h1>
      </div>
      {shown && <h2 className="text-[20px] font-title leading-snug text-[#0F172A]">{t("stockFared.heading")}</h2>}
      <p data-deliveries-note="" className="text-[17px] font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
    </PosPage>
  );
}
