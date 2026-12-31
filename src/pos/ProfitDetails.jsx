import { useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { formatQuantity } from "../lib/quantity.js";
import { useBackHandler } from "./browserBack.js";
import { Amount, amountText } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { StripCard, StripTable } from "./Strips.jsx";

// Wiring 33 PROFIT DETAILS (8 Dec 2026): the line "Profit counts N of M sales lines" on the profit card
// is a 48px tappable row with a chevron; it opens a sheet (bottom sheet on the phone, small dialog on
// wide) with the counted items, the items not counted and the amounts typed without an item, for the
// same period as the card. Hide amounts hides every money figure; names and quantities stay.

const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";
const HELPER = "text-helper font-body leading-snug text-[#475569]";

// The line on the card. It wraps at 340px and stays 48px or taller; the chevron says it opens.
export function ProfitCountsRow({ children, onOpen }) {
  return (
    <button type="button" data-profit-counts="" onClick={onOpen} aria-haspopup="dialog" className={`flex min-h-12 w-full min-w-0 items-center gap-2 rounded-[14px] px-1 text-left text-[17px] font-name leading-snug text-[#0F172A] ${FOCUS_RING}`}>
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
    </button>
  );
}

// A sign that is a real minus (U+2212), never a hyphen, and none while hidden.
function Signed({ pesewas, hidden, minus = pesewas < 0 }) {
  return <>{minus && !hidden ? "−" : ""}<Amount hidden={hidden} pesewas={Math.abs(pesewas)} /></>;
}

// One row: the name and quantity (a long name wraps), a small line under it, and the right side.
function DetailRow({ name, quantityMilli, unit, line, right, ...rest }) {
  return (
    <li {...rest} className="flex min-h-12 min-w-0 items-center gap-3 border-t border-edge-soft py-2 first:border-t-0">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="break-words text-[17px] font-name leading-snug text-[#0F172A]">
          {name}{quantityMilli !== undefined && <span className="whitespace-nowrap font-body">{` × ${formatQuantity(quantityMilli, unit)}`}</span>}
        </span>
        {line && <span className={HELPER}>{line}</span>}
      </span>
      {right}
    </li>
  );
}

// rules_global.column_headings point 9: Item, Quantity, Sold, Paid for one, Profit. A phone has no room for five
// columns: there Item and Profit are the columns, and the other three stand under the name with their words.
function CountedFact({ word, children }) {
  return <span data-counted-fact="" className="whitespace-nowrap">{word} {children}</span>;
}

function SectionTitle({ id, children }) {
  return <CardTitle id={id} tone="text-[#0F172A]" className="pt-1">{children}</CardTitle>;
}

export function ProfitDetailsSheet({ details, profitPesewas, period, hidden, wide = false, onAddCost, onClose }) {
  const closeRef = useRef(null);
  useBackHandler(true, onClose);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  // When the rows do not add up to Sales (logged in buildProfitDetails), only Profit counted is shown.
  const rows = details.matches;
  const amountRight = (pesewas, extra = "") => <strong className={`shrink-0 whitespace-nowrap text-[17px] font-amount ${extra}`}><Signed hidden={hidden} pesewas={pesewas} /></strong>;

  return (
    <div data-profit-details-sheet="" className={`fixed inset-0 z-50 flex justify-center bg-slate-950/60 ${wide ? "items-center p-4" : "items-end"}`} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="profit-details-title"
        onKeyDown={handleKeyDown}
        className={`safe-bottom relative flex max-h-full w-full min-w-0 flex-col gap-2 overflow-y-auto bg-white p-5 shadow-2xl ${wide ? "max-w-[720px] rounded-[28px] border border-edge" : SHEET_EDGE}`}
      >
        {!wide && <SheetHandle />}
        <div className="flex min-w-0 flex-col">
          {/* The one Close, at the top (sweep_30b U23: no second one at the bottom); focus starts on it. */}
          <SheetHeader title={t("money.profitDetails")} titleId="profit-details-title" onClose={onClose} closeLabel={t("collect.close")} closeRef={closeRef} closeProps={{ "data-close-profit-details": "" }} />
          {period && <p data-profit-details-period="" className="text-[17px] font-body leading-snug text-[#0F172A]">{period}</p>}
        </div>

        {rows && details.counted.length > 0 && (
          <StripCard aria-labelledby="profit-details-counted" title={t("money.profitDetailsCounted")} titleProps={{ as: "h3", id: "profit-details-counted" }}>
            <LimitedList rows={details.counted}>{(shownRows) => (
              <StripTable
                columns={[{ id: "item", head: t("items.nameFallback") }, ...(wide ? [{ id: "quantity", head: t("deliveries.quantity") }, { id: "sold", head: t("deliveries.sold") }, { id: "paid", head: t("stock.paidForOne") }] : []), { id: "profit", head: t("deliveries.profit") }]}
                rows={shownRows.map((row) => {
                  const quantity = formatQuantity(row.quantityMilli, row.unit);
                  const sold = <Amount hidden={hidden} pesewas={row.soldPesewas} />;
                  const paid = <Amount hidden={hidden} pesewas={row.costEachPesewas} />;
                  return {
                    key: row.key,
                    "data-counted-row": "",
                    cells: { item: row.name, quantity, sold, paid, profit: <Signed hidden={hidden} pesewas={row.profitPesewas} /> },
                    helper: !wide && <span className="flex flex-wrap gap-x-3">
                      <CountedFact word={t("deliveries.quantity")}>{quantity}</CountedFact>
                      <CountedFact word={t("deliveries.sold")}>{sold}</CountedFact>
                      <CountedFact word={t("stock.paidForOne")}>{paid}</CountedFact>
                    </span>
                  };
                })}
              />
            )}</LimitedList>
          </StripCard>
        )}

        <ul className="flex min-w-0 flex-col border-t-[3px] border-edge-mid">
          {rows && details.corrected > 0 && (
            <DetailRow data-row="corrected" name={t("money.profitDetailsCorrected")} right={<strong className="shrink-0 whitespace-nowrap text-[17px] font-amount"><Signed hidden={hidden} pesewas={details.corrected} minus /></strong>} />
          )}
          {/* Returns (2.5.0): what they take off this profit, the refund less the cost that came back with it. */}
          {rows && Boolean(details.returned) && (
            <DetailRow data-row="returned" name={t("money.returned")} right={amountRight(-details.returned)} />
          )}
          <li data-row="profit-counted" className="flex min-h-12 min-w-0 items-center justify-between gap-3 py-2">
            <CardTitle as="span" className="break-words">{t("money.profitDetailsProfitCounted")}</CardTitle>
            <strong className="shrink-0 whitespace-nowrap text-[18px] font-amount text-[#0F172A]"><Signed hidden={hidden} pesewas={profitPesewas} /></strong>
          </li>
        </ul>

        {rows && (details.notCounted.length > 0 || details.typed) && (
          <section aria-labelledby="profit-details-not-counted" className="flex min-w-0 flex-col">
            {/* Wiring 33: the quiet 1px line of the Not counted rows between Profit counted and this heading,
                16px above (row padding 8 + gap 8) and below (12 + the heading's 4). */}
            <hr data-profit-details-divider="" aria-hidden="true" className="m-0 mb-3 border-0 border-t border-edge-soft" />
            <SectionTitle id="profit-details-not-counted">{t("money.profitDetailsNotCounted")}</SectionTitle>
            <LimitedList rows={details.notCounted}>{(shownRows) => (
            <ul className="flex min-w-0 flex-col">
              {shownRows.map((row) => (
                <DetailRow
                  key={row.key}
                  data-not-counted-row=""
                  name={row.name}
                  quantityMilli={row.quantityMilli}
                  unit={row.unit}
                  line={amountText("money.profitDetailsCostNotSet", { sold: row.soldPesewas }, hidden)}
                  right={row.canAddCost && onAddCost ? (
                    // rules_global.button_system: never an underlined link; the outlined "other" look, its own width.
                    <PosSecondaryButton type="button" data-add-cost="" onClick={() => onAddCost(row.productId)} aria-label={t("money.profitDetailsAddCostFor", { item: row.name })} className="shrink-0 whitespace-nowrap px-3">
                      {t("money.profitDetailsAddCost")}
                    </PosSecondaryButton>
                  ) : null}
                />
              ))}
              {details.typed && (
                <DetailRow
                  data-row="typed"
                  name={t("money.profitDetailsTyped")}
                  line={details.typed.lines === 1 ? t("money.profitDetailsLineOne") : t("money.profitDetailsLines", { n: details.typed.lines })}
                  right={amountRight(details.typed.pesewas, "text-[#475569]")}
                />
              )}
            </ul>
            )}</LimitedList>
          </section>
        )}
      </section>
    </div>
  );
}
