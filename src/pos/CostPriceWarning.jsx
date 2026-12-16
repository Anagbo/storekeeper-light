import { AlertTriangle } from "lucide-react";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";
import { posText as t } from "./i18n.js";

// The cost price warning, one look on Stock arrived (80), Edit item (40) and New item (41): the app's
// amber notice style (never red) with its existing warning icon and the words. Never blocks Save.
export default function CostPriceWarning({ id, className = "" }) {
  return (
    <span id={id} data-cost-price-warning="" data-amber-notice="" className={`flex items-start gap-2 px-3 py-2 text-[17px] font-body leading-snug ${AMBER_NOTICE} ${AMBER_NOTICE_TEXT} ${className}`}>
      <AlertTriangle size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0">{t("stock.priceNotAboveCost")}</span>
    </span>
  );
}
