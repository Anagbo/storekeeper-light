import { useEffect, useRef, useState } from "react";
import { ChevronUp } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { saleLineCount } from "../lib/saleItems.js";
import { saleStripPlacement } from "../config/saleStrip.js";
import SellModeSwitch from "./SellModeSwitch.jsx";
import CustomerTile from "./CustomerTile.jsx";
import { PosPage } from "./PosComponents.jsx";
import SellBar, { SELL_BAR_PX } from "./SellBar.jsx";
import OverStockNotice from "./OverStockNotice.jsx";
import { isOverStock } from "./useStockOf.js";
import { posText as t } from "./startTexts.js";
import { ItemSearch, keepTileClear, OwnerNeedsItems, SELECTED_TILE_COLOURS, SellTiles, useSellCart } from "./SellItemsParts.jsx";
import SaleSheet from "./SaleSheet.jsx";
import { hasItemLine } from "./useRequireItems.js";
import { useTypingOnSell } from "./typingOnSell.js";
import { useChargeSheet } from "./useChargeSheet.js";

// itemsRequired: rules_global.sell_items_first 4 (a salesperson, the owner's setting on, an item in the
// shop): no switch, the quiet tile above the tiles, Next only once an item is in the sale.
// params.saleSheetOpen: the quantity of a line was tapped in the sheet; back from How many? (38) the
// sheet is open again (SALE SHEET point 4). The flag is dropped as soon as the screen shows.
// background: drawn under the Review and pay sheet (layout_v2 point 8 step b), inert (PosApp passes handlers
// that do nothing).
// strip: the strip after a sale (layout_v2 point 9), above the bar; PosApp passes it only while it shows.

// sell_tiles_four point 12: on a screen 700px high or more the switch, the customer and Find item stay under the shop
// bar; on a shorter one, and while the keyboard is up, Find item alone. White, so no tile shows through; the 8px above
// are for the switch's tick. 6px more below than the page's gap: a tile's Less pill takes a tap 18px above its tile,
// and nothing may lie over that. With the customer's sheet in them the rows go over the bar. On the shorter screen
// those 6px come out of the gap above Find item, so the tiles keep their place and four rows of them show.
const STUCK = "top-0 z-[6] -mx-4 -mt-2 bg-white px-4 pt-2 sm:-mx-6 sm:px-6";
const TOP_ROWS = `contents [@media(min-height:700px)]:sticky [@media(min-height:700px)]:mb-1.5 [@media(min-height:700px)]:flex [@media(min-height:700px)]:flex-col [@media(min-height:700px)]:gap-3 has-[[aria-modal]]:z-[60] ${STUCK}`;
const FIND_ROW = `[@media(max-height:699px)]:sticky [@media(max-height:699px)]:-mt-3 [@media(max-height:699px)]:mb-1.5 [@media(max-height:699px)]:pt-1.5 ${STUCK}`;
const FIND_ROW_TYPING = `sticky mb-1.5 ${STUCK}`;

// How long the over-stock notice of a tap stays over the tiles.
const OVER_STOCK_NOTICE_MS = 5000;

export default function SellWithItems({ params = {}, itemsRequired = false, onAmount, onNavigate, onUpdateParams, background = false, strip = null, topNote = null }) {
  const sale = useSellCart({ params, onNavigate, onUpdateParams, bestSellersFirst: true });
  const { result, cart, total, error } = sale;
  const needsItem = itemsRequired && !hasItemLine(cart);
  // Next shows its reason while it is off for an empty sale too (rules_global.disabled_control_reason).
  const nextReason = needsItem || !cart.length;
  // KEYBOARD (layout_v2 point 7): while Find item has focus the switch, the bar and the tab bar are hidden.
  const [typing, typingHandlers] = useTypingOnSell();
  const count = saleLineCount(cart);
  const topStrip = saleStripPlacement() === "top" ? strip : null;
  const [sheetOpen, setSheetOpen] = useState(() => Boolean(params.saleSheetOpen));
  const showSheet = sheetOpen && count > 0;
  const barRef = useRef(null);
  const summaryRef = useRef(null);
  const headingRef = useRef(null);
  const wasOpen = useRef(showSheet);

  // Which tapped item and quantity the notice is about; goneKey is the one whose time is up.
  const overKey = isOverStock(sale.tapped.product, sale.tapped.sellingMilli) ? `${sale.tapped.product.id}:${sale.tapped.sellingMilli}` : "";
  const [goneKey, setGoneKey] = useState("");
  useEffect(() => {
    if (!overKey) {
      setGoneKey("");
      return undefined;
    }
    const timer = setTimeout(() => setGoneKey(overKey), OVER_STOCK_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [overKey]);

  useEffect(() => {
    if (params.saleSheetOpen) onUpdateParams?.({ saleSheetOpen: undefined });
  }, []);
  // The last line removed in the sheet: it closes, and a later item never opens it again by itself.
  useEffect(() => {
    if (!count) setSheetOpen(false);
  }, [count]);
  // Closed: focus goes back to the summary (or to the screen's heading when the summary went with the last line).
  useEffect(() => {
    if (wasOpen.current && !showSheet) (summaryRef.current ?? headingRef.current)?.focus?.({ preventScroll: true });
    wasOpen.current = showSheet;
  }, [showSheet]);

  // Next opens Review and pay (55), a sheet over Sell (layout_v2 point 8 step b).
  const nextRef = useRef(null);
  const nextDisabled = !cart.length || result === undefined || needsItem;
  const openCharge = () => onNavigate("ReviewAndPay", { amountPesewas: total, saleItems: cart });
  useChargeSheet({ enabled: !background, ready: !nextDisabled, openCharge, nextRef });

  const closeSheet = () => setSheetOpen(false);
  // A line's quantity in the sheet opens How many? (38); the sheet comes back open on return.
  function quantityFromSheet(line) {
    onUpdateParams?.({ saleSheetOpen: true });
    sale.openQuantity(line);
  }

  // layout_v2 point 7 THE BAR (V2-2, was wiring 20 NEXT BAR STAYS IN VIEW): the bar (SellBar) sticks to the bottom
  // of the page area directly above the tab bar, so the page drops its overflow (clip keeps sideways overflow cut
  // without making the page its own scroll box) and its bottom padding; the bar keeps its own place at the end, so
  // the last tile is never under it. No Back: 20 is the Sell tab's root. It hides while Find item has focus.
  // SUMMARY BUTTON ABOVE NEXT (27 Dec 2026): in the 30px slot above the full-width Next, 13px, cut with an ellipsis.
  // With no lines it is Next's reason, as plain text. With lines it is the summary button (the item count words; the
  // total is in Next's own label), in the look of a selected item tile, and it opens the sale sheet; with lines but
  // Next off (a salesperson's sale with only an Other amount line) it shows the reason instead of the count and still
  // opens the sheet. Either way the text is Next's description.
  // The button is 30px high, so its tap area (the ::before) is 48px: down to Next and 8px up over the foot of the
  // page area; the spacer below keeps the last tile clear of it.
  // SALE SHEET: on the phone the lines live in the sheet only, opened from this button.
  // While it is open the tiles and Find item are dimmed and inert; the bar stays usable. The button is not drawn then
  // (so it is not in the focus order): its slot stays, empty, so Next does not move, and Next has no description.
  const lineId = nextReason ? "items-next-why" : "items-sale-summary";
  const lineText = (
    <span id={lineId} data-sale-line-text="" className="min-w-0 truncate">
      {nextReason ? t("sellItems.addItemToContinue") : t(count === 1 ? "sellItems.saleCountOne" : "sellItems.saleCountMany", { count })}
    </span>
  );
  const summaryButton = (
    <button
      ref={summaryRef}
      type="button"
      data-sale-summary=""
      aria-label={t("sellItems.showSale")}
      aria-haspopup="dialog"
      aria-expanded={false}
      onClick={() => setSheetOpen(true)}
      // The ::before is measured from inside the 2px border: -6px is Next's top. It never reaches past the sides (the
      // border takes a tap itself), so it adds no sideways overflow.
      className={`relative flex h-[30px] w-full min-w-0 items-center justify-center gap-1 rounded-[18px] border-2 px-2 ${SELECTED_TILE_COLOURS} text-helper font-button leading-tight text-primary before:absolute before:inset-x-0 before:-bottom-1.5 before:h-12 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}
    >
      {lineText}
      <ChevronUp size={16} aria-hidden="true" className="shrink-0" />
    </button>
  );
  const reasonLine = <p className="flex min-h-4 min-w-0 text-helper font-body leading-tight text-[#475569]">{lineText}</p>;
  const barLine = count === 0 ? reasonLine : showSheet ? null : summaryButton;

  return (
    // The room at the top is that of 15 (Sell.jsx), so Items and Amount do not move from one mode to the other
    // (rules_global.items_page point 12, on the phone too since 24 Dec 2026).
    <PosPage style={{ paddingTop: 14 }} className="flex flex-col gap-3 overflow-x-clip! overflow-y-visible! pb-0! lg:pb-0!">
      <div className="contents" inert={showSheet} {...typingHandlers}>
        {/* layout_v2 point 7: no title row on the Sell tab root (the tab is the title); the heading stays for a
            screen reader, visually hidden, with its existing words. */}
        <h1 ref={headingRef} tabIndex={-1} className="sr-only">{t("sellItems.title")}</h1>
        {/* rules_global.sale_strip_placement 2: the top placement, under the header above the inputs. It hides
            while Find item has focus, as the bottom one does with its bar. */}
        {topStrip && <div data-sale-strip-top="" className={typing ? "hidden" : "-mt-[14px]"}>{topStrip}</div>}
        {topNote}
        {itemsRequired && <OwnerNeedsItems />}
        <div data-sell-stuck="" className={typing ? "contents" : TOP_ROWS}>
          {!itemsRequired && result?.products?.length > 0 && <SellModeSwitch mode="items" onChange={onAmount} className={typing ? "hidden!" : ""} />}
          {/* Price levels: the customer and the level of the sale, above the items; nothing in a shop with one level. */}
          <CustomerTile />
          <div data-sell-stuck="" className={typing ? FIND_ROW_TYPING : FIND_ROW}>
            <ItemSearch query={sale.query} onChange={sale.setQuery} />
          </div>
        </div>

        <div onFocus={keepTileClear}>
          <SellTiles sale={sale} tight onNewItem={() => onNavigate("NewItem")} />
        </div>

        {/* The tap that added one more than there is: the notice of How many? (38), under the tiles so none moves, and
            kept in view above the bar. There it can lie over tiles, so it takes no tap and goes by itself. */}
        {!showSheet && overKey !== "" && overKey !== goneKey && (
          <div data-tap-over-stock="" className="pointer-events-none sticky z-[5]" style={{ bottom: typing ? 0 : SELL_BAR_PX }}>
            <OverStockNotice {...sale.tapped} />
          </div>
        )}
        {error && !showSheet && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      </div>
      {showSheet && <div data-sale-sheet-dim="" aria-hidden="true" className="fixed inset-0 z-[9] bg-slate-950/60" onClick={closeSheet} />}
      {/* Extra room at the end of the list, over the summary's tap area (with the page's gaps, 24px above the bar). */}
      {count > 0 && <div data-sale-line-room="" aria-hidden="true" />}
      <SellBar
        barRef={barRef}
        nextRef={nextRef}
        hidden={typing}
        line={barLine}
        nextLabel={t("sellItems.next", { amount: formatGhs(total) })}
        nextDisabled={nextDisabled}
        nextDescribedBy={showSheet ? undefined : lineId}
        onNext={openCharge}
        strip={topStrip ? null : strip}
      >
        {showSheet && <SaleSheet cart={cart} error={error} barRef={barRef} onUpdateCart={sale.updateCart} onQuantity={quantityFromSheet} onClose={closeSheet} />}
      </SellBar>
    </PosPage>
  );
}
