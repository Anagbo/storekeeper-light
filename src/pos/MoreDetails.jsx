import { ChevronRight } from "lucide-react";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { useClosesForOtherSeller, useOtherSellerChosen } from "./otherSeller.js";
import { PosPage } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { SECONDARY_TINT } from "./softTile.js";

// rules_global.analysis_screens point 1: one list screen with two doors, the row at the bottom of My money and
// the row in the Menu (account sheet, sidebar). Owner only: view_reports, and on a shared phone nobody else
// chosen on 87.

const ROW = `flex w-full shrink-0 items-center gap-2 rounded-2xl ${SECONDARY_TINT} px-4 text-left text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`;

// tall: a card of More details on wide (96px).
function Row({ label, tall = false, className = "", ...props }) {
  return (
    <button type="button" {...props} className={`${ROW} ${tall ? "min-h-24" : "min-h-14"} ${className}`}>
      <span className="min-w-0 flex-1">{label}</span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

// The row at the bottom of My money.
export function MoreDetailsRow({ onOpen, className = "" }) {
  const reports = useCan("view_reports");
  const otherSeller = useOtherSellerChosen();
  if (!reports || otherSeller !== false) return null;
  return <Row data-more-details-row="" label={t("details.title")} onClick={onOpen} className={className} />;
}

// The three groups (rules_global.analysis_screens point 2).
const GROUPS = [["WhatSells", "details.whatSells"], ["HowMyStockFared", "details.stock"], ["CustomersAndSellers", "details.customers"]];

export default function MoreDetails({ onBack, onNavigate }) {
  const { wide, wideMyMoney, mode } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const groups = shown && GROUPS.map(([route, label]) => <Row key={route} data-details-group={route} label={t(label)} onClick={() => onNavigate(route)} tall={wide} />);
  return (
    // Wide (wide_v2 F): three cards in one row from 1024px, two columns below it.
    <PosPage wide={wide} rail={mode === "rail"} className={`flex flex-col ${wide ? "gap-6" : "gap-3"}`}>
      <ScreenHeader title={t("details.title")} onBack={onBack} wide={wide} />
      {wide ? <div data-details-cards="" className={`grid min-w-0 gap-4 ${wideMyMoney ? "grid-cols-3" : "grid-cols-2"}`}>{groups}</div> : groups}
    </PosPage>
  );
}
