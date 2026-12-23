import { useEffect, useRef, useState } from "react";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { SaleLines } from "./SellItemsParts.jsx";

// Wiring 20 SALE SHEET (12 Dec 2026), phone only: "This sale" rises from the Next bar (it is drawn inside
// the bar, just above it), so Back and Next stay visible and usable under it; that is why it is a dialog
// without aria-modal. The lines are 20's own SaleLines, unchanged. Built like ProfitDetailsSheet: focus
// goes to Close, Escape and the phone's Back (useBackHandler) close it; SellWithItems draws the dimmed
// layer over the tiles, makes them inert and puts focus back on the summary row.
// No shadow: it would fall on the bar under the sheet (rules_global.sweep_30b point 10); the dimmed layer sets it apart.
// barRef: the Next bar; the sheet is at most 70% of the screen and never reaches above the page area.
export default function SaleSheet({ cart, error, barRef, onUpdateCart, onQuantity, onClose }) {
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [maxHeight, setMaxHeight] = useState(null);
  useBackHandler(true, onClose);

  useEffect(() => {
    closeRef.current?.focus?.({ preventScroll: true });
    if (typeof window === "undefined") return undefined;
    function handleKeyboard(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
    }
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    function fit() {
      const bar = barRef?.current;
      if (!bar?.getBoundingClientRect) return;
      const areaTop = bar.closest("[data-page-area]")?.getBoundingClientRect().top ?? 0;
      setMaxHeight(Math.max(0, Math.floor(Math.min(window.innerHeight * 0.7, bar.getBoundingClientRect().top - areaTop))));
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [barRef]);

  return (
    <section
      role="dialog"
      aria-labelledby="sale-sheet-title"
      data-sale-sheet=""
      className={`absolute inset-x-0 bottom-full flex max-h-[70dvh] min-w-0 flex-col ${SHEET_EDGE} bg-white`}
      style={maxHeight === null ? undefined : { maxHeight }}
    >
      <SheetHandle />
      <SheetHeader title={t("sellItems.thisSale")} titleId="sale-sheet-title" onClose={onClose} closeLabel={t("money.profitDetailsClose")} closeRef={closeRef} closeProps={{ "data-close-sale-sheet": "" }} className="px-4 pb-2 pt-3" />
      <div data-sale-sheet-lines="" className="flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain px-4 pb-3">
        <SaleLines cart={cart} onUpdateCart={onUpdateCart} onQuantity={onQuantity} />
        {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      </div>
    </section>
  );
}
