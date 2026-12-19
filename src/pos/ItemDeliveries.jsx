import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { loadHideAmounts } from "../db/preferences.js";
import { canSeeBatchCosts, loadStockBatches } from "../db/stockBatches.js";
import { formatDate } from "../lib/formatDate.js";
import { isRecordId } from "../lib/ids.js";
import { formatGhs } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { useCan } from "../sync/role.js";
import { Amount, HiddenAmount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { PosBackButton, PosCard, PosPage } from "./PosComponents.jsx";
import { useOtherSellerChosen } from "./otherSeller.js";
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

// The item's deliveries, newest first (the engine gives them oldest first). Opening and found stock are
// batches too, but not deliveries.
export function deliveriesOf({ batches }) {
  return batches.filter(({ source }) => source === "delivery").reverse();
}

// A loss has a real minus sign (U+2212), as on My money.
const profitText = (pesewas) => (pesewas < 0 ? `−${formatGhs(-pesewas)}` : formatGhs(pesewas));

// The lines of one delivery under its date: [label, value]. A line with no value is left out; a missing cost
// is said in words and has no profit, never 0. seesCost false: nothing about cost or profit at all.
// A delivery whose last goods were lost (not sold) has no Sold out.
// hidden: Hide amounts (Home, My money) hides the money figures; the quantities and dates stay.
export function deliveryLines(batch, unit, seesCost, hidden) {
  const soldOut = batch.soldOutBy === "sale";
  const lines = [];
  if (seesCost) lines.push(batch.unitCostPesewas === null ? [t("deliveries.costNotEntered"), null] : [t("stock.paidForOne"), <Amount pesewas={batch.unitCostPesewas} hidden={hidden} />]);
  lines.push([t("deliveries.sold"), formatQuantity(batch.soldMilli, unit)]);
  // Lost goods are a quantity only, never money: Sold + Lost + Left is the delivery's quantity.
  if (batch.lostMilli > 0) lines.push([t("deliveries.lost"), formatQuantity(batch.lostMilli, unit)]);
  lines.push(
    [t("deliveries.left"), formatQuantity(batch.leftMilli, unit)],
    [t("deliveries.sales"), <Amount pesewas={batch.salesPesewas} hidden={hidden} />]
  );
  // Hidden, a loss has no minus either.
  if (seesCost && batch.profitPesewas !== null) lines.push([t("deliveries.profit"), hidden ? <HiddenAmount /> : profitText(batch.profitPesewas)]);
  if (batch.firstSaleAt !== null) lines.push([t("deliveries.firstSale"), formatDate(batch.firstSaleAt)]);
  if (soldOut) lines.push([t("deliveries.soldOut"), formatDate(batch.soldOutAt)], [t("deliveries.daysToSellOut"), String(batch.daysToSellOut)]);
  return lines;
}

function DeliveryCard({ batch, unit, seesCost, hidden }) {
  return (
    <PosCard readOnly data-delivery={batch.id}>
      <h2 className="flex flex-wrap items-baseline justify-between gap-x-3 text-[18px] font-title leading-snug text-[#0F172A]">
        <span>{t("deliveries.arrived")} {formatDate(batch.arrivedAt)}</span>
        <span data-delivery-quantity="" className="whitespace-nowrap font-amount tabular-nums">{formatQuantity(batch.quantityMilli, unit)}</span>
      </h2>
      {batch.countedBeforeRecorded && <p data-delivery-after-count="" className="text-[17px] font-body text-[#475569]">{t("deliveries.recordedAfterCount")}</p>}
      <dl className="mt-2 flex flex-col gap-1">
        {deliveryLines(batch, unit, seesCost, hidden).map(([label, value]) => (
          <div key={label} data-delivery-line={label} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-[17px] leading-snug text-[#0F172A]">
            <dt className="font-body">{label}</dt>
            {value !== null && <dd className="ml-auto whitespace-nowrap font-amount tabular-nums">{value}</dd>}
          </div>
        ))}
      </dl>
    </PosCard>
  );
}

// The figures, read once while the screen is open (nothing is stored): null until they are here. They are read
// again when the right to see profit changes.
function useItemBatches(itemId, ready) {
  const seesProfit = useCan("view_profit");
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    setLoaded(null);
    (async () => {
      const seesCost = await canSeeBatchCosts();
      const result = (await loadStockBatches({ productIds: [itemId], withCost: seesCost })).get(itemId) ?? null;
      if (live) setLoaded({ result, seesCost });
    })().catch((error) => {
      console.error(`Could not load the deliveries of item ${itemId}.`, error);
      if (live) setLoaded({ failed: true, result: null, seesCost: false });
    });
    return () => { live = false; };
  }, [itemId, ready, seesProfit]);
  return loaded && { ...loaded, seesCost: loaded.seesCost && seesProfit };
}

export default function ItemDeliveries({ itemId, onBack }) {
  // undefined while it is read, null when there is none.
  const item = useLiveQuery(async () => (isRecordId(itemId) ? await db.products.get(itemId) : null) ?? null, [itemId], undefined);
  const otherSeller = useOtherSellerChosen();
  // Somebody else was chosen on 87 while it was open.
  useEffect(() => { if (otherSeller === true) onBack(); }, [otherSeller]);
  const removed = item === null || (item !== undefined && isDeleted(item));
  const shown = Boolean(item) && !removed && otherSeller === false;
  const loaded = useItemBatches(itemId, shown);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const hidden = useLiveQuery(loadHideAmounts, [], undefined) !== false;
  const loading = !removed && (!shown || !loaded);
  const result = shown ? loaded?.result : null;
  // rules_global.batch_engine point 7: no figures for an item whose unit changed after it was sold.
  const deliveries = result && !result.unitChanged ? deliveriesOf(result) : [];

  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("deliveries.title")}</h1>
      </div>
      {(removed || (shown && loaded?.failed)) && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 text-[17px] font-name text-rose-950">{t(removed ? "items.notFound" : "items.loadFailed")}</p>}
      {shown && <p data-deliveries-item="" className="break-words text-[18px] font-name text-[#0F172A]">{item.name}</p>}
      <p data-deliveries-note="" className="text-[17px] font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
      {loading && <p role="status" className="rounded-xl bg-slate-100 p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>}
      {result && !deliveries.length && <p data-empty-hint="" className="text-[17px] font-body">{t(result.unitChanged ? "deliveries.unitChanged" : "deliveries.empty")}</p>}
      {/* Counting was switched off while it was open: the loader gives nothing. */}
      {shown && loaded && !loaded.failed && !result && <p className="text-[17px] font-body">{t("stock.notCounted")}</p>}
      {deliveries.map((batch) => <DeliveryCard key={batch.id} batch={batch} unit={result.unit} seesCost={loaded.seesCost} hidden={hidden} />)}
    </PosPage>
  );
}
