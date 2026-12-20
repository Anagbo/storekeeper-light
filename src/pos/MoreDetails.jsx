import { ChevronRight } from "lucide-react";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { useClosesForOtherSeller, useOtherSellerChosen } from "./otherSeller.js";
import { PosBackButton, PosPage } from "./PosComponents.jsx";
import { SECONDARY_TINT } from "./softTile.js";

// rules_global.analysis_screens point 1: one list screen with two doors, the row at the bottom of My money and
// the row in the Menu (account sheet, sidebar). Owner only: view_reports, and on a shared phone nobody else
// chosen on 87.

const ROW = `flex min-h-14 w-full shrink-0 items-center gap-2 rounded-2xl ${SECONDARY_TINT} px-4 text-left text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`;

function Row({ label, className = "", ...props }) {
  return (
    <button type="button" {...props} className={`${ROW} ${className}`}>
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
  const shown = useClosesForOtherSeller(onBack);
  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("details.title")}</h1>
      </div>
      {shown && GROUPS.map(([route, label]) => <Row key={route} data-details-group={route} label={t(label)} onClick={() => onNavigate(route)} />)}
    </PosPage>
  );
}
