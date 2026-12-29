import { useEffect, useRef, useState } from "react";
import CustomerTile from "./CustomerTile.jsx";
import SellModeSwitch, { sellColumns } from "./SellModeSwitch.jsx";
import { Banknote, Check, Smartphone, Split, UserRound } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { AddButton, PaymentTile, PosPage, PosPrimaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { posText as t } from "./startTexts.js";
import { ItemSearch, keepTileClear, OwnerNeedsItems, SellTiles, StackedSaleLines, useSellCart } from "./SellItemsParts.jsx";
import { useItemsSaleSave } from "./useItemsSaleSave.js";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import OverStockNotice from "./OverStockNotice.jsx";
import { hasItemLine } from "./useRequireItems.js";
import { isDoneEnter } from "./sellKeyboard.js";
import { TYPE_WEIGHTS } from "./theme.js";
import { useLineInView, useSalePanelFit } from "./useSalePanel.js";

// Wide D9 (wide_layout.screens["20 and 55 Sell with items"], same_as_phone (d)): 20 and 55 on one screen.
// Left: Find item, the item tiles, + New item and the Other amount tile. Right: "This sale" with the
// lines exactly as on phone 20, Total, How is it paid? as four tiles and Done. The tiles, lines and cart
// are phone 20's parts; the payment choice and Done are phone 55's hook, so Done saves exactly what 55
// saves through the same onSaveSale. Next is not shown: Done replaces it.

const paymentChoices = [
  { value: "cash", label: "sell.cash", icon: Banknote },
  { value: "momo", label: "sell.momo", icon: Smartphone },
  { value: "owe", label: "sell.owe", icon: UserRound }
];

// What 55 holds in its params (20's Next hands it amountPesewas and saleItems; Back from 16 and 18 adds
// splitDraft and creditReason). Only these travel to 16, 17 and 61, as from 55.
const SALE_PARAM_KEYS = ["splitDraft", "creditReason", "paymentChoice"];
function saleParams(params, cart, total) {
  const picked = { amountPesewas: total, saleItems: cart };
  for (const key of SALE_PARAM_KEYS) if (params[key] !== undefined) picked[key] = params[key];
  return picked;
}

// The pane is at least 440px wide (about 376px inside the padding). The amount is 40px up to 10 characters,
// then shrinks with its length to 28px: tabular digits at weight 700 are about 0.62em wide.
function totalFontSize(text) {
  if (text.length <= 10) return 40;
  return Math.max(28, Math.min(40, Math.floor(360 / (text.length * 0.62))));
}

// rules_global.sell_payment_tiles_wide (29 Dec 2026): 56px, the icon beside the word on one line, the tick on the corner as
// on Items and Amount (so nothing is clipped). Only these four; 55 on the phone and Collect keep the large tiles.
const PAY_TILE = "h-14 min-h-14! flex-row! justify-center gap-2! overflow-visible! whitespace-nowrap px-1! text-[17px]! [&_[data-tile-tick]]:right-0 [&_[data-tile-tick]]:-top-1";
const PAY_ICON = 22;

// sell_tiles_four point 12: the switch and Find item stay at the top of the item column, white so no tile shows
// through. 6px more below than the column's gap: a tile's Less pill takes a tap 18px above its tile.
const TOP_ROWS = "sticky top-0 z-[6] -mx-2 -mt-3 mb-1.5 flex flex-col gap-3 bg-white px-2 pt-3";

// sell_tiles_four point 11: the sale panel stays in view while the item list scrolls, its top level with the switch.
// Its height is that of useSalePanelFit (here only until that is known): 8px stay free under it, so it takes 32 of the
// page's 40px of padding. Only the box of the lines shrinks. Being sticky it is one layer: with a dialog of its own
// open (the customer's) it goes over the tiles and the signed-in line.
// In a window of 850px or less its parts stand closer, or at 800px two lines with their price levels would not fit.
const SALE_PANEL = "sticky top-3 -mb-8 flex max-h-[calc(100dvh-3.25rem)] min-w-0 flex-col gap-3 overflow-y-auto rounded-[20px] border border-edge bg-white px-[17px] py-(--panel-pad) [--panel-pad:17px] *:shrink-0 has-[[aria-modal]]:z-[60] [@media(max-height:850px)]:gap-2 [@media(max-height:850px)]:[--panel-pad:11px]";
const LINES = "space-y-2 [@media(max-height:850px)]:space-y-1";
// Point 14: the lines scroll between the top of the panel and its foot. The padding is room for the focus lines.
const LINES_BOX = "-mx-1.5 -my-1 min-w-0 px-1.5 py-1";
// In a low window the panel scrolls as a whole, under its button, which goes down to the panel's edge. What comes into
// view (a line, the focus) stops above it (fit.pinned). The panel needs the same height both ways, or it would not
// find back: the margin over the button takes away the padding that only this way has.
const WHOLE = { panel: "scroll-pt-3", lines: "", button: "sticky -bottom-(--panel-pad) z-[1] -mx-[17px] [@media(max-height:850px)]:-mt-1 [@media(max-height:850px)]:pt-1 -mb-(--panel-pad) shadow-[0_-1px_0_var(--color-edge-soft)] bg-white px-[17px] pb-(--panel-pad)" };
const LINES_ONLY = { panel: "", lines: "shrink! overflow-y-auto", button: "[@media(max-height:850px)]:pt-0" };

// background: 37 or 38 is open as a dialog over this screen; it takes no keys then.
// itemsRequired: rules_global.sell_items_first 4 (a salesperson, the owner's setting on, an item in the
// shop): no switch and no Other amount tile, the quiet tile above the tiles, and the sale goes on (Done,
// MoMo, Owe, Split) only once an item is in it.
export default function SellWithItemsWide({ params = {}, layout, itemsRequired = false, onBack, onOtherAmount, onNavigate, onUpdateParams, onSaveSale, background = false, topNote = null }) {
  const sale = useSellCart({ params, onNavigate, onUpdateParams });
  const { result, cart, total } = sale;
  const pay = useItemsSaleSave({ params: saleParams(params, cart, total), saleItems: cart, totalPesewas: total, onNavigate, onUpdateParams, onSaveSale });
  const { paymentMethod, busy, largeAmount } = pay;
  const needsItem = itemsRequired && !hasItemLine(cart);
  // A keypad-only sale (one_path_select_first 5: the Other amount line alone) does not wait for the item list.
  const hasCart = cart.length > 0 && (result !== undefined || !hasItemLine(cart)) && !needsItem;
  const doneDisabled = !hasCart || busy;

  // The customer dialog of the tile is open: Enter there never records the sale.
  const [choosingCustomer, setChoosingCustomer] = useState(false);

  useEffect(() => {
    if (background) return undefined;
    function handleKeyboard(event) {
      if (largeAmount.open || choosingCustomer || !isDoneEnter(event) || doneDisabled) return;
      event.preventDefault();
      // one_path_select_first 4: Enter follows the bottom button (the save runs only with Cash chosen).
      pay.continueSale();
    }
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, [background, doneDisabled, paymentMethod, total, largeAmount.open, choosingCustomer]);

  const error = sale.error || pay.error;
  const panelRef = useRef(null);
  const linesRef = useRef(null);
  const fit = useSalePanelFit(panelRef, linesRef);
  const scrolls = fit.whole ? WHOLE : LINES_ONLY;
  useLineInView(linesRef, cart);
  return (
    // The page is no scroll box of its own, or the sale panel would stick to it instead of to the area that scrolls.
    <PosPage wide rail={layout?.mode === "rail"} className="flex flex-col gap-5 overflow-x-clip! overflow-y-visible! tabular-nums">
      {/* The sidebar's name of the page, as on 15 (rules_global.wide_v2 E). */}
      <ScreenHeader wide title={t("sell.title")} onBack={onBack} backProps={{ disabled: busy }} />
      {topNote}
      <div data-sell-items-wide="" className="grid min-h-0 flex-1 items-start gap-6" style={sellColumns(layout?.mode)}>
        <div className="flex min-w-0 flex-col gap-3">
          {itemsRequired && <OwnerNeedsItems />}
          <div data-sell-stuck="" className={TOP_ROWS}>
            {!itemsRequired && result?.products?.length > 0 && <SellModeSwitch wide mode="items" onChange={onOtherAmount} />}
            <ItemSearch query={sale.query} onChange={sale.setQuery} />
          </div>
          <div onFocus={keepTileClear}>
            <SellTiles
              sale={sale}
              foot={{ onNewItem: () => onNavigate("NewItem"), onOtherAmount: itemsRequired ? undefined : onOtherAmount }}
              // sweep_30b point 48: an empty shop has one hint only, the one that says how to add an item.
              after={result?.products?.length > 0 && <p className="text-helper text-slate-600">{t("sellItems.tapToAdd")}</p>}
              gridClassName="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3"
              emptyClassName="col-span-full rounded-xl border-2 border-edge-mid bg-white p-3 text-[17px]"
              tileClassName="hover:brightness-95 [&_[data-tile-name]]:text-[17px] [&_[data-tile-price]]:text-[17px] [&_[data-count-badge]]:text-[17px]"
            />
          </div>
        </div>

        <section ref={panelRef} data-sale-panel="" aria-labelledby="this-sale" style={{ maxHeight: fit.maxHeight, scrollPaddingBottom: fit.pinned }} className={`${SALE_PANEL} ${scrolls.panel}`}>
          {/* Price levels: the customer and the level of the sale, first in the pane (design section 11). */}
          <CustomerTile onOpenChange={setChoosingCustomer} />
          <CardTitle as="h2" id="this-sale">{t("sellItems.thisSale")}</CardTitle>
          <div ref={linesRef} data-sale-lines="" className={`${LINES_BOX} ${scrolls.lines}`}>
            {cart.length > 0
              ? <StackedSaleLines cart={cart} onUpdateCart={sale.updateCart} onQuantity={sale.openQuantity} products={result?.products} className={LINES} />
              : <p className="text-[17px] text-slate-600">{t("sellItems.emptySale")}</p>}
          </div>
          {/* Total: label and amount side by side while they fit; a long amount wraps the label above it, and
              the amount shrinks (never below 28px) so it is never clipped. */}
          <div data-sale-total="" className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t-2 border-edge-soft pt-3 [@media(max-height:850px)]:pt-2">
            <strong className="text-[21px] font-name text-[#0F172A]">{t("review.total")}</strong>
            <output aria-live="polite" className="ml-auto whitespace-nowrap text-right text-[#0F172A]" style={{ fontSize: totalFontSize(formatGhs(total)), fontWeight: TYPE_WEIGHTS.amountBig, lineHeight: 1.15 }}>{formatGhs(total)}</output>
          </div>
          <p id="items-how-paid" className="text-[17px] font-name text-slate-600">{t("review.howPaid")}</p>
          <div role="group" aria-labelledby="items-how-paid" className="grid grid-cols-2 gap-3 [@media(max-height:850px)]:gap-2">
            {/* one_path_select_first 2 (ITEM 26): the shared PaymentTile, as on 55; a tap only selects. */}
            {paymentChoices.map(({ value, label, icon: Icon }) => (
              <PaymentTile
                key={value}
                icon={Icon}
                iconSize={PAY_ICON}
                selected={paymentMethod === value}
                disabled={value !== "cash" && (!hasCart || busy)}
                aria-describedby={value !== "cash" && !hasCart && !busy ? "items-done-why" : undefined}
                onClick={() => pay.choosePayment(value)}
                className={PAY_TILE}
              >
                <span>{t(label)}</span>
              </PaymentTile>
            ))}
            <AddButton plus={false} size="tile" pressed={paymentMethod === "split"} aria-label={t("review.split")} data-split-55="" disabled={!hasCart || busy} aria-describedby={!hasCart && !busy ? "items-done-why" : undefined} onClick={() => pay.choosePayment("split")} className={`${PAY_TILE} ${paymentMethod === "split" ? "bg-light!" : "hover:bg-light-hover"}`}>
              {/* One icon that says split, turned so that it points to the right. */}
              <Split size={PAY_ICON} aria-hidden="true" className="shrink-0 rotate-90" />
              <span>{t("review.split")}</span>
            </AddButton>
          </div>
          <OverStockNotice {...sale.tapped} />
          {/* What went wrong stays in view with the button. */}
          <div data-sale-button="" className={`flex flex-col gap-3 pt-2 ${scrolls.button}`}>
            {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{error}</p>}
            {/* one_path_select_first 4 (ITEM 25): the “not sure it saved” notice with Try again, as on 15. */}
            <SaveAttemptNotice saveAttempt={pay.saveAttempt} busy={busy} onTryAgain={() => void pay.saveSale(true)} />
            <div className="flex flex-col gap-2 [@media(max-height:850px)]:gap-1">
              {/* one_path_select_first 3: Done (check icon) saves for Cash; Next (saves nothing) for MoMo, Owe and Split. */}
              <PosPrimaryButton type="button" onClick={pay.continueSale} disabled={doneDisabled} aria-describedby={doneDisabled && !busy ? "items-done-why" : undefined} className="h-14 enabled:hover:bg-primary-pressed">
                {busy ? t("sell.saving") : paymentMethod === "cash" ? <><Check size={24} aria-hidden="true" /> {t("sell.done")}</> : t("credit.next")}
              </PosPrimaryButton>
              <p id="items-done-why" className="min-h-[26px] text-center text-helper text-slate-600">{doneDisabled && !busy ? t(itemsRequired ? "sellItems.addItemToContinue" : "sellItems.doneWhy") : ""}</p>
            </div>
          </div>
        </section>
      </div>
      {largeAmount.dialog}
    </PosPage>
  );
}
