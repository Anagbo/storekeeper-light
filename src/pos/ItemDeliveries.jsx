import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { isRecordId } from "../lib/ids.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { PosBackButton, PosPage } from "./PosComponents.jsx";
import { useOtherSellerChosen } from "./sellingAsHooks.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// rules_global.analysis_screens point 3: the deliveries of ONE item, opened from the row on its details
// (40 and the wide pane). Owner only: view_reports, and on a shared phone nobody else chosen on 87.

// The row on the item's details. Nothing for an item that does not count stock.
export function DeliveriesRow({ item, pane = false, disabled, onOpen }) {
  const reports = useCan("view_reports");
  const otherSeller = useOtherSellerChosen();
  if (item?.trackStock !== true || !reports || otherSeller !== false) return null;
  return (
    <button type="button" data-deliveries-row="" disabled={disabled} onClick={onOpen} className={`flex min-h-14 w-full shrink-0 items-center gap-2 rounded-2xl ${SECONDARY_TINT} px-3 text-left text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 ${SECONDARY_DISABLED}${pane ? " @[440px]:w-1/2" : ""}`}>
      <span className="min-w-0 flex-1">{t("deliveries.title")}</span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

export default function ItemDeliveries({ itemId, onBack }) {
  // undefined while it is read, null when there is none.
  const item = useLiveQuery(async () => (isRecordId(itemId) ? await db.products.get(itemId) : null) ?? null, [itemId], undefined);
  const otherSeller = useOtherSellerChosen();
  // Somebody else was chosen on 87 while it was open.
  useEffect(() => { if (otherSeller === true) onBack(); }, [otherSeller]);
  const removed = item === null || (item !== undefined && isDeleted(item));
  const shown = Boolean(item) && !removed && otherSeller === false;

  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("deliveries.title")}</h1>
      </div>
      {removed && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 text-[17px] font-name text-rose-950">{t("items.notFound")}</p>}
      {shown && <p data-deliveries-item="" className="break-words text-[18px] font-name text-[#0F172A]">{item.name}</p>}
      <p data-deliveries-note="" className="text-[17px] font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
    </PosPage>
  );
}
