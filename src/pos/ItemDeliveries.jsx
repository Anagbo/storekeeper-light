import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { loadHideAmounts } from "../db/preferences.js";
import { formatDate } from "../lib/formatDate.js";
import { isRecordId } from "../lib/ids.js";
import { formatGhs } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { useCan } from "../sync/role.js";
import { AuthErrorLine } from "./AuthForm.jsx";
import CorrectDelivery from "./CorrectDelivery.jsx";
import { focusElement } from "./dialogFocus.js";
import { Amount, HiddenAmount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { LimitedList } from "./LimitedList.jsx";
import { PosCard, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { useClosesForOtherSeller, useOtherSellerChosen } from "./otherSeller.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";
import { useStockBatches } from "./useStockBatches.js";
import { useWideDialogs } from "./WideDialog.jsx";

// rules_global.analysis_screens point 3: the deliveries of ONE item, opened from the row on its details
// (40 and the wide pane). Owner only: view_reports, and on a shared phone nobody else chosen on 87.

// The row on the item's details. Nothing for an item that does not count stock.
export function DeliveriesRow({ item, pane = false, disabled, onOpen }) {
  const reports = useCan("view_reports");
  const otherSeller = useOtherSellerChosen();
  if (item?.trackStock !== true || !reports || otherSeller !== false) return null;
  return (
    <button type="button" data-deliveries-row="" disabled={disabled} onClick={onOpen} className={`flex min-h-14 w-full shrink-0 items-center gap-2 rounded-2xl ${SECONDARY_TINT} px-3 text-left text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}${pane ? " @[440px]:w-1/2" : ""}`}>
      <span className="min-w-0 flex-1">{t("deliveries.title")}</span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

// The item's deliveries, with its opening and found stock among them by date, newest first. The engine gives
// them oldest first, but the opening stock before a delivery that arrived earlier.
function newestFirst({ batches }) {
  return [...batches].reverse().sort((left, right) => right.arrivedAt - left.arrivedAt);
}

// A loss has a real minus sign (U+2212), as on My money.
const profitText = (pesewas) => (pesewas < 0 ? `−${formatGhs(-pesewas)}` : formatGhs(pesewas));

// The lines of one delivery under its date: [label, value]. A line with no value is left out; a missing cost
// is said in words and has no profit, never 0. seesCost false: nothing about cost or profit at all.
// A delivery whose last goods were lost (not sold) has no Sold out.
// hidden: Hide amounts (Home, My money) hides the money figures; the quantities and dates stay.
function deliveryLines(batch, unit, seesCost, hidden) {
  const lines = [];
  if (seesCost) lines.push(batch.unitCostPesewas === null ? [t("deliveries.costNotEntered"), null] : paidForOneLine(batch, hidden));
  lines.push(...quantityLines(batch, unit), salesLine(batch, hidden));
  if (seesCost && batch.profitPesewas !== null) lines.push(profitLine(batch, hidden));
  if (batch.firstSaleAt !== null) lines.push([t("deliveries.firstSale"), formatDate(batch.firstSaleAt)]);
  if (batch.soldOutBy === "sale") lines.push([t("deliveries.soldOut"), formatDate(batch.soldOutAt)], [t("deliveries.daysToSellOut"), String(batch.daysToSellOut)]);
  return lines;
}

const paidForOneLine = (batch, hidden) => [t("stock.paidForOne"), <Amount pesewas={batch.unitCostPesewas} hidden={hidden} />];
export const salesLine = ({ salesPesewas }, hidden) => [t("deliveries.sales"), <Amount pesewas={salesPesewas} hidden={hidden} />];
// Hidden, a loss has no minus either.
export const profitLine = (batch, hidden) => [t("deliveries.profit"), hidden ? <HiddenAmount /> : profitText(batch.profitPesewas)];
// Lost goods are a quantity only, never money: Sold + Lost + Left is the quantity of the batch.
export const quantityLines = (batch, unit) => [
  [t("deliveries.sold"), formatQuantity(batch.soldMilli, unit)],
  ...(batch.lostMilli > 0 ? [[t("deliveries.lost"), formatQuantity(batch.lostMilli, unit)]] : []),
  [t("deliveries.left"), formatQuantity(batch.leftMilli, unit)]
];

// Opening and found stock: its quantities and Sales as a delivery has them (sweep_30b point U1), and its cost and
// profit only when it has a cost (found stock never has one). "Cost not entered" is said of a delivery only.
function stockLines(batch, unit, seesCost, hidden) {
  const costed = seesCost && batch.unitCostPesewas !== null;
  return [...(costed ? [paidForOneLine(batch, hidden)] : []), ...quantityLines(batch, unit), salesLine(batch, hidden), ...(costed ? [profitLine(batch, hidden)] : [])];
}

// One card: its heading, its quantity and its lines. `data` is the mark that says what it is.
// headingId: for a control in the card (children) that the heading describes.
function BatchCard({ data, heading, headingId, quantity, note = null, lines, children }) {
  return (
    <PosCard readOnly {...data}>
      <CardTitle as="h2" id={headingId} className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span>{heading}</span>
        <span data-delivery-quantity="" className="ml-auto whitespace-nowrap font-amount tabular-nums">{quantity}</span>
      </CardTitle>
      {note}
      {/* rules_global.column_headings point 5: striped here, 40px a row; the cards of the Stock page are not (they open something). */}
      <dl className="row-stripes mt-2 flex flex-col">
        {lines.map(([label, value]) => (
          <div key={label} data-delivery-line={label} className="flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-x-3 text-[17px] leading-snug text-[#0F172A]">
            <dt className="font-body">{label}</dt>
            {value !== null && <dd className="ml-auto whitespace-nowrap font-amount tabular-nums">{value}</dd>}
          </div>
        ))}
      </dl>
      {children}
    </PosCard>
  );
}

// onCorrect: null for a person who may not correct a delivery (rules_global.delivery_correction point 1). A line
// that was corrected or removed is not here: the engine leaves it out with its reversal, and the line that
// replaced it can be corrected again.
function DeliveryCard({ batch, unit, seesCost, hidden, readingAgain, onCorrect }) {
  const wide = useWideDialogs();
  const headingId = `delivery-${batch.id}`;
  return (
    <BatchCard
      data={{ "data-delivery": batch.id }}
      headingId={headingId}
      heading={`${t("deliveries.arrived")} ${formatDate(batch.arrivedAt)}`}
      quantity={formatQuantity(batch.quantityMilli, unit)}
      note={batch.countedBeforeRecorded && <p data-delivery-after-count="" className="text-helper font-body text-[#475569]">{t("deliveries.recordedAfterCount")}</p>}
      lines={deliveryLines(batch, unit, seesCost, hidden)}
    >
      {onCorrect && (
        <PosSecondaryButton type="button" data-correct-delivery="" aria-describedby={headingId} aria-disabled={readingAgain || undefined} onClick={() => onCorrect(batch)} className={`mt-3 w-full${wide ? " ml-auto max-w-[200px]" : ""}`}>
          {t("deliveries.correct")}
        </PosSecondaryButton>
      )}
    </BatchCard>
  );
}

// Stock that did not come with a delivery: the first count, or goods a later count found.
function StockCard({ batch, unit, seesCost, hidden }) {
  const heading = t(batch.source === "opening" ? "deliveries.opening" : "deliveries.found");
  return (
    <BatchCard
      data={{ "data-stock-group": batch.source }}
      heading={`${heading} ${formatDate(batch.arrivedAt)}`}
      quantity={formatQuantity(batch.quantityMilli, unit)}
      lines={stockLines(batch, unit, seesCost, hidden)}
    />
  );
}

// Sales that no batch gave (the engine's `before` and `unassigned`): how many and for how much. Nothing when
// there are none.
function SalesCard({ name, heading, group, unit, hidden }) {
  if (group.soldMilli <= 0) return null;
  return <BatchCard data={{ "data-stock-group": name }} heading={heading} quantity={formatQuantity(group.soldMilli, unit)} lines={[salesLine(group, hidden)]} />;
}

export default function ItemDeliveries({ itemId, onBack }) {
  // undefined while it is read, null when there is none.
  const item = useLiveQuery(async () => (isRecordId(itemId) ? await db.products.get(itemId) : null) ?? null, [itemId], undefined);
  const ownerAlone = useClosesForOtherSeller(onBack);
  const removed = item === null || (item !== undefined && isDeleted(item));
  const shown = Boolean(item) && !removed && ownerAlone;
  // Read again after a correction, and after a refused one (another phone's change may have come in).
  const [version, setVersion] = useState(0);
  const readAgain = () => setVersion((count) => count + 1);
  const loaded = useStockBatches(itemId, shown, version);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const hidden = useLiveQuery(loadHideAmounts, [], undefined) !== false;
  const loading = !removed && (!shown || !loaded);
  const result = shown ? loaded?.items.get(itemId) ?? null : null;
  // rules_global.batch_engine point 7: no figures for an item whose unit changed after it was sold.
  const figures = result && !result.unitChanged ? result : null;
  const batches = figures ? newestFirst(figures) : [];
  const seesCost = loaded?.seesCost === true;
  const mayCorrect = useCan("correct_debts") && ownerAlone;
  // The saved stock event of the line that is being corrected, or null.
  const [correcting, setCorrecting] = useState(null);
  const [openFailed, setOpenFailed] = useState(false);
  const opener = useRef(null);
  const wide = useWideDialogs();
  const page = useLayoutContext();
  // While the lines of before are still shown, none of them can be corrected: one is no longer there.
  const readingAgain = Boolean(loaded) && loaded.version !== version;

  // A batch of a delivery has its event's id.
  async function correct(batch) {
    if (readingAgain) return;
    setOpenFailed(false);
    if (typeof document !== "undefined") opener.current = document.activeElement;
    try {
      const event = await db.stockEvents.get(batch.id);
      if (event) setCorrecting(event);
      else setOpenFailed(true);
    } catch (error) {
      console.error("Could not read the delivery.", error?.name);
      setOpenFailed(true);
    }
  }
  // The phone's sheet gives the focus back to the button that opened it (the dialog on wide does it itself).
  function closeSheet() {
    setCorrecting(null);
    if (!wide) focusElement(opener.current);
  }

  // Wide (rules_global.wide_v2 F): the whole page, the cards in two columns from 1024px, newest first from left to right.
  const cardsIn = (cards) => (page.wideMyMoney ? <div data-delivery-cards="" className="grid min-w-0 grid-cols-2 gap-4">{cards}</div> : cards);
  return (
    <PosPage wide={Boolean(page.wide)} rail={page.mode === "rail"} className="flex flex-col gap-3">
      <ScreenHeader title={t("deliveries.title")} onBack={onBack} wide={Boolean(page.wide)} />
      {(removed || (shown && loaded?.failed)) && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t(removed ? "items.notFound" : "items.loadFailed")}</p>}
      {shown && <p data-deliveries-item="" className="break-words text-[18px] font-name text-[#0F172A]">{item.name}</p>}
      {openFailed && <AuthErrorLine>{t("deliveries.correctFailed")}</AuthErrorLine>}
      <p data-deliveries-note="" className="text-helper font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
      {loading && <p role="status" className="rounded-xl bg-light-press p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>}
      {result && !batches.some(({ source }) => source === "delivery") && <p data-empty-hint="" className="text-[17px] font-body">{t(result.unitChanged ? "deliveries.unitChanged" : "deliveries.empty")}</p>}
      {/* Counting was switched off while it was open: the loader gives nothing. */}
      {shown && loaded && !loaded.failed && !result && <p className="text-[17px] font-body">{t("stock.notCounted")}</p>}
      {/* The key is the place, not the id: a corrected line has a new id and the focus stays on its Correct. */}
      <LimitedList rows={batches} resetKey={itemId} rowSelector="[data-delivery], [data-stock-group]">{(shownRows) => (
      shownRows.length > 0 && cardsIn(shownRows.map((batch, place) => {
        const Card = batch.source === "delivery" ? DeliveryCard : StockCard;
        return <Card key={place} batch={batch} unit={result.unit} seesCost={seesCost} hidden={hidden} readingAgain={readingAgain} onCorrect={mayCorrect ? (line) => void correct(line) : null} />;
      }))
      )}</LimitedList>
      {(figures?.before.soldMilli > 0 || figures?.unassigned.soldMilli > 0) && cardsIn(<>
        <SalesCard name="soldBefore" heading={t("deliveries.soldBefore")} group={figures.before} unit={figures.unit} hidden={hidden} />
        <SalesCard name="soldMore" heading={t("deliveries.soldMore")} group={figures.unassigned} unit={figures.unit} hidden={hidden} />
      </>)}
      {shown && mayCorrect && correcting && <CorrectDelivery event={correcting} item={item} onClose={closeSheet} onCorrected={() => { closeSheet(); readAgain(); }} onRefused={readAgain} />}
    </PosPage>
  );
}
