import { useEffect, useRef, useState } from "react";
import { ChevronUp } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { saleLineCount } from "../lib/saleItems.js";
import SellModeSwitch from "./SellModeSwitch.jsx";
import { PosPage, PosPrimaryButton, PosBottomRow } from "./PosComponents.jsx";
import { posText as t } from "./i18n.js";
import { ItemSearch, ItemTiles, OwnerNeedsItems, SELECTED_TILE_COLOURS, SELECTED_TILE_TEXT, useSellCart } from "./SellItemsParts.jsx";
import SaleSheet from "./SaleSheet.jsx";
import { hasItemLine } from "./useRequireItems.js";

// itemsRequired: rules_global.sell_items_first 4 (a salesperson, the owner's setting on, an item in the
// shop): no switch, the quiet tile above the tiles, Next only once an item is in the sale.
// params.saleSheetOpen: the quantity of a line was tapped in the sheet; back from How many? (38) the
// sheet is open again (SALE SHEET point 4). The flag is dropped as soon as the screen shows.
export default function SellWithItems({ params = {}, itemsRequired = false, onBack: leaveSell, onAmount, onNavigate, onUpdateParams }) {
  const sale = useSellCart({ params, onNavigate, onUpdateParams, bestSellersFirst: true });
  const { result, cart, total, error } = sale;
  const needsItem = itemsRequired && !hasItemLine(cart);
  // Next shows its reason while it is off for an empty sale too (rules_global.disabled_control_reason).
  const nextReason = needsItem || !cart.length;
  const [searching, setSearching] = useState(false);
  const count = saleLineCount(cart);
  const [sheetOpen, setSheetOpen] = useState(() => Boolean(params.saleSheetOpen));
  const showSheet = sheetOpen && count > 0;
  const barRef = useRef(null);
  const summaryRef = useRef(null);
  const backRef = useRef(null);
  const wasOpen = useRef(showSheet);

  useEffect(() => {
    if (params.saleSheetOpen) onUpdateParams?.({ saleSheetOpen: undefined });
  }, []);
  // The last line removed in the sheet: it closes, and a later item never opens it again by itself.
  useEffect(() => {
    if (!count) setSheetOpen(false);
  }, [count]);
  // Closed: focus goes back to the summary row (or Back when the row went with the last line).
  useEffect(() => {
    if (wasOpen.current && !showSheet) (summaryRef.current ?? backRef.current)?.focus?.({ preventScroll: true });
    wasOpen.current = showSheet;
  }, [showSheet]);

  const closeSheet = () => setSheetOpen(false);
  // Back with the sheet open closes the sheet first, as the phone's Back does: it never leaves Sell then.
  function onBack() {
    if (showSheet) closeSheet();
    else leaveSell?.();
  }
  // A line's quantity in the sheet opens How many? (38); the sheet comes back open on return.
  function quantityFromSheet(line) {
    onUpdateParams?.({ saleSheetOpen: true });
    sale.openQuantity(line);
  }

  // Wiring 20 NEXT BAR STAYS IN VIEW: the Back and Next row sticks to the bottom of the page area (the
  // shell's scroll area), so the page drops its overflow (clip keeps sideways overflow cut without making
  // the page its own scroll box) and its bottom padding; the bar keeps its own place at the end, so the
  // last tile is never under it. It hides while Find item has focus (the keyboard is open).
  // SALE SHEET: on the phone the lines live in the sheet only, opened from the summary row in the bar.
  // While it is open the tiles and Find item are dimmed and inert; the bar stays usable.
  return (
    <PosPage className="flex flex-col gap-3 overflow-x-clip! overflow-y-visible! pb-0! lg:pb-0!">
      <div className="contents" inert={showSheet}>
        <h1 className="text-2xl font-title">{t("sellItems.title")}</h1>
        {itemsRequired ? <OwnerNeedsItems /> : result?.products?.length > 0 && <SellModeSwitch mode="items" onChange={onAmount} />}
        <ItemSearch query={sale.query} onChange={sale.setQuery} onFocusChange={setSearching} />

        <ItemTiles
          cart={cart}
          products={sale.products}
          result={result}
          normalizedQuery={sale.normalizedQuery}
          deferOffscreen
          onChoose={sale.chooseProduct}
          onNewItem={() => onNavigate("NewItem")}
        />

        {error && !showSheet && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 font-name text-rose-950">{error}</p>}
      </div>
      {showSheet && <div data-sale-sheet-dim="" aria-hidden="true" className="fixed inset-0 z-[9] bg-slate-950/60" onClick={closeSheet} />}
      <div ref={barRef} data-next-bar="" className={`${searching ? "hidden" : "flex"} sticky bottom-0 z-10 -mx-4 mt-auto flex-col gap-1 border-t border-[#E2E8F0] bg-white px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+12px)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8`}>
        {showSheet && <SaleSheet cart={cart} error={error} barRef={barRef} onUpdateCart={sale.updateCart} onQuantity={quantityFromSheet} onClose={closeSheet} />}
        {count > 0 && (
          <button
            ref={summaryRef}
            type="button"
            data-sale-summary=""
            aria-label={t("sellItems.showSale")}
            aria-haspopup="dialog"
            aria-expanded={showSheet}
            onClick={() => setSheetOpen(true)}
            className={`flex h-12 min-w-0 items-center justify-between gap-2 rounded-[14px] border-2 ${SELECTED_TILE_COLOURS} px-3 text-left text-[17px] font-button ${SELECTED_TILE_TEXT} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800`}
          >
            <span className="min-w-0 truncate">{t(count === 1 ? "sellItems.saleCountOne" : "sellItems.saleCountMany", { count })}</span>
            <ChevronUp size={24} aria-hidden="true" className="shrink-0" />
          </button>
        )}
        <PosBottomRow inBar onBack={onBack} backRef={backRef} reason={nextReason ? <p id="items-next-why" className="text-[15px] text-[#475569]">{t("sellItems.addItemToContinue")}</p> : null}>
          <PosPrimaryButton type="button" disabled={!cart.length || result === undefined || needsItem} aria-describedby={nextReason ? "items-next-why" : undefined} onClick={() => onNavigate("ReviewAndPay", { amountPesewas: total, saleItems: cart })}>
            {t("sellItems.next", { amount: formatGhs(total) })}
          </PosPrimaryButton>
        </PosBottomRow>
      </div>
    </PosPage>
  );
}
