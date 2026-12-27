import { useEffect, useRef, useState } from "react";
import { formatGhs, toPesewas } from "../lib/money.js";
import { normalizeSaleItems, saleLineCount, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { saleStripPlacement } from "../config/saleStrip.js";
import { BOTTOM_ROW_PAGE, PosCard, PosPage, PosPrimaryButton } from "./PosComponents.jsx";
import SellBar from "./SellBar.jsx";
import { useChargeSheet } from "./useChargeSheet.js";
import { SECONDARY_TINT } from "./softTile.js";
import { posText as t } from "./i18n.js";
import { getSellKeyAction } from "./sellKeyboard.js";
import { PHONE_LAYOUT } from "./layout.js";
import { TYPE_WEIGHTS } from "./theme.js";
import LastSaleBox from "./LastSaleBox.jsx";
import { loadLastSaleToday } from "./lastSale.js";
import { getShopState } from "../db/shopState.js";
import { askSellerFirst, switchSeller } from "../sync/sellingAs.js";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";

// Keypad keys on 15: 62px, shorter on short screens (never under 48px; the gaps stay 8px) so that Next
// fits above the bottom bar without scrolling where it can.
const KEY_HEIGHT_15 = "52px";
import { payStepCart } from "./routes.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { pesewasToAmountText, pressAmountKey } from "./amountKeypad.js";

// Wiring 15: the draft (what is typed and the added items) lives in the route parameters, like the split
// screen, so it is still there when the owner comes back with Back. amountText is the pad as typed.
import SellModeSwitch, { sellColumns } from "./SellModeSwitch.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";

// rules_global.one_path_select_first 1 and 5 (ITEM 27): 15 only builds the sale. There is no payment row,
// no save and no large-amount check here: the bottom button is always “Next · {total}” and opens Review and
// pay (55), where the method is chosen and the sale is saved. A keypad-only sale goes with saleItems [] and
// amountPesewas, exactly the params the old tiles sent; creditReason and splitDraft travel with it.
// background: drawn under the Review and pay sheet (layout_v2 point 8 step b), inert: it takes no keys and
// writes nothing.
// strip: the strip after a sale (layout_v2 point 9), above the bar on the phone; PosApp passes it only while it shows.
// onBack: for the wide header (the phone's 15 is a tab root).
export default function Sell({ params = {}, onBack, onNavigate, onUpdateParams, layout = PHONE_LAYOUT, loadLastSale = loadLastSaleToday, background = false, strip = null, topNote = null }) {
  const [amount, setAmount] = useState(typeof params.amountText === "string"
    ? params.amountText
    : Number.isSafeInteger(params.amountPesewas) && params.amountPesewas > 0
      ? pesewasToAmountText(params.amountPesewas)
      : "");
  const saleItems = normalizeSaleItems(params.saleItems ?? []);
  const amountPesewas = toPesewas(amount);
  const itemTotalPesewas = totalSaleItemsPesewas(saleItems);
  const hasSaleItems = saleItems.length > 0;
  const canSave = Number.isSafeInteger(amountPesewas) && amountPesewas > 0 &&
    (!hasSaleItems || amountPesewas === itemTotalPesewas);
  const hasAmount = Number.isSafeInteger(amountPesewas) && amountPesewas > 0;
  // sell_items_first 7 and 8: items kept from 20 make 15 the pay step. The typed amount is the Other
  // amount line on top of the items; Next carries the whole cart, never the typed amount alone.
  const payStep = hasSaleItems ? null : payStepCart(params, hasAmount ? amountPesewas : 0);
  const payItems = payStep ? payStep.saleItems : saleItems;
  const payPesewas = payStep ? payStep.amountPesewas : amountPesewas;
  const canGoOn = payStep ? Number.isSafeInteger(payPesewas) && payPesewas > 0 : canSave;
  // Shared phone (wiring 15, 87): the chip "Selling as {name}" with Switch; with nobody chosen, Next and
  // the Items segment ask 87 first (askSellerFirst) and go on once a person is chosen. The draft stays in
  // the params. A phone that is not shared shows nothing of this.
  const sellerList = useSellerList();
  const sellingAs = useSellingAs();
  const seller = sellerList.shared && sellingAs.seller && sellingAs.shopId === getShopState().shopId ? sellingAs.seller : null;

  // An amount that arrives from outside (not the one typed here) replaces what is on the pad. Every value
  // this screen wrote to the params and has not yet seen come back is its own echo, never outside: a key
  // typed before an echo renders would otherwise roll the pad back (12 then 3 showed GH₵13.00), and with two
  // writes in flight (12, then 123) the late echo of 12 must not win either. The params arrive in the order
  // they were written, so an echo also retires every older write; an outside amount clears the queue.
  const sentPesewas = useRef([]);
  useEffect(() => {
    if (!Number.isSafeInteger(params.amountPesewas)) return;
    const echo = sentPesewas.current.indexOf(params.amountPesewas);
    if (echo !== -1) {
      sentPesewas.current = sentPesewas.current.slice(echo + 1);
      return;
    }
    sentPesewas.current = [];
    if (params.amountPesewas !== (toPesewas(amount) ?? 0)) setAmount(pesewasToAmountText(params.amountPesewas));
  }, [params.amountPesewas]);

  // Keep the draft in the route parameters.
  useEffect(() => {
    const pesewas = Number.isSafeInteger(amountPesewas) && amountPesewas > 0 ? amountPesewas : 0;
    if (!onUpdateParams || background) return;
    if (params.amountText === amount && params.amountPesewas === pesewas) return;
    // A value that never comes back (the params already held it) stays queued until a later echo retires it.
    if (sentPesewas.current.at(-1) !== pesewas) sentPesewas.current.push(pesewas);
    onUpdateParams({ amountText: amount, amountPesewas: pesewas });
  }, [amount]);

  function appendDigit(digit) {
    if (hasSaleItems) return;
    setAmount((current) => pressAmountKey(current, digit));
  }

  useEffect(() => {
    if (background) return undefined;
    function handleKeyboard(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const action = getSellKeyAction(event);
      if (!action) return;
      // Enter is never passed to a focused pad key: it is Next when Next is enabled, otherwise nothing.
      event.preventDefault();
      if (action.key) appendDigit(action.key);
      else if (action.done && canGoOn) finish();
    }

    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, [amount, canGoOn, payPesewas]);

  // Next: Review and pay (55) with every line (or the typed amount alone, saleItems []); the method is
  // chosen and the sale saved there. On a shared phone with nobody chosen, 87 first; the draft is kept.
  function finish() {
    if (!canGoOn) return;
    if (askSellerFirst(finish)) return;
    onNavigate("ReviewAndPay", {
      amountPesewas: payPesewas,
      saleItems: payItems,
      ...(typeof params.creditReason === "string" && { creditReason: params.creditReason }),
      ...(params.splitDraft && { splitDraft: params.splitDraft })
    });
  }
  // Phone: Next opens Review and pay as a sheet over Sell (layout_v2 point 8 step b).
  const nextRef = useRef(null);
  useChargeSheet({ enabled: !layout.wide && !background, ready: canGoOn, openCharge: finish, nextRef });
  const finishLabel = t("sellItems.next", { amount: formatGhs(Number.isSafeInteger(payPesewas) ? payPesewas : 0) });
  const amountLabel = t(payStep ? "sellItems.otherAmount" : "sell.customerPays");
  // One count for the hint "{count} added." and the badge on the Items segment (sell_items_first 1).
  const lineCount = payStep ? payStep.count : saleLineCount(saleItems);
  const itemsHint = payStep || hasSaleItems
    ? t(lineCount === 1 ? "sell.itemsAddedOne" : "sell.itemsAddedMany", { count: lineCount })
    : t("sell.itemsNone");

  function openItems() {
    if (askSellerFirst(openItems)) return;
    onNavigate("SellWithItems", { amountPesewas, saleItems });
  }

  const sellerChip = seller ? (
    <div data-selling-as="" className="flex min-h-[64px] items-center gap-3 rounded-[16px] border border-edge bg-white py-[7px] pl-[17px] pr-[7px]">
      <p className="min-w-0 flex-1 break-words text-[17px] font-name text-[#0F172A]">{t("sell.sellingAs", { name: seller.name })}</p>
      <button type="button" onClick={switchSeller} className={`min-h-12 shrink-0 rounded-[14px] border-2 border-transparent ${SECONDARY_TINT} px-5 text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>
        {t("sell.switchSeller")}
      </button>
    </div>
  ) : null;
  // sell_items_first 1 (changed 12 Dec 2026): the switch ALWAYS shows on 15, with a count badge on Items when
  // the sale has lines; Items does what the removed "+ Add items" button did. On the phone the 48px switch
  // takes the removed 44px button's place, so it gives back 4px of the gap below it: the page is not taller.
  const modeSwitch = <SellModeSwitch mode="amount" count={lineCount} onChange={openItems} wide={layout.wide} className={layout.wide ? "" : "-mb-1"} />;

  const nextDisabled = !canGoOn;
  const topStrip = saleStripPlacement() === "top" ? strip : null;

  if (layout.wide) {
    // Wide 15 (D2, D15; wide_layout.screens["15 Sell"]; one_path_select_first 6): left, the amount and a
    // keypad that fills the height; right, the Items row, Next directly under it (wide_v2, W3) with one
    // line saying why it is disabled, then the quiet Last sale box. The same controls, labels and handlers as
    // the phone; only the layout changes.
    return (
      <PosPage wide rail={layout.mode === "rail"} className="flex flex-col gap-5 tabular-nums">
        <ScreenHeader title={t("sell.title")} onBack={onBack} wide />
        {topNote}
        <div data-sell-wide="" className="grid min-h-0 flex-1 gap-6" style={sellColumns(layout.mode)}>
          <div className="flex min-h-0 min-w-0 flex-col gap-3">
            {modeSwitch}
            {sellerChip}
            <section className="amount-fit-container rounded-[20px] border border-edge bg-white px-[25px] py-[17px] text-right">
              <p className="text-[17px] font-name text-slate-600">{amountLabel}</p>
              <output aria-live="polite" className="block min-w-0 whitespace-nowrap text-[#0F172A]" style={{ fontSize: "clamp(28px, 11.5cqi, 56px)", fontWeight: TYPE_WEIGHTS.amountBig, lineHeight: 1.15 }}>{formatGhs(amountPesewas ?? 0)}</output>
            </section>
            <AmountKeypad label={t("sell.enterAmount")} disabled={hasSaleItems} onKey={appendDigit} fill maxKeyHeight={layout.mode === "rail" ? 80 : undefined} />
            {!hasSaleItems && <p className="mt-auto text-center text-helper font-body text-[#475569]">{t("sell.keyboardHint")}</p>}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <section className="flex flex-col gap-1 rounded-[20px] border border-edge bg-white px-[17px] py-[15px]">
              <div className="flex items-center justify-between gap-3">
                <CardTitle as="h2" tight>{t("sell.items")}</CardTitle>
              </div>
              <p data-items-hint="" className="text-helper font-body text-[#475569]">{itemsHint}</p>
            </section>
            <div className="flex flex-col gap-2">
              <PosPrimaryButton type="button" onClick={finish} disabled={nextDisabled} aria-describedby={nextDisabled ? "sell-done-why" : undefined} className="h-[76px] min-h-0 rounded-[18px] border-0 text-[26px] enabled:hover:bg-primary-pressed">
                {finishLabel}
              </PosPrimaryButton>
              <p id="sell-done-why" className="min-h-[26px] text-center text-helper text-slate-600">{nextDisabled ? t("sell.doneWhy") : ""}</p>
            </div>
            <LastSaleBox load={loadLastSale} />
          </div>
        </div>
      </PosPage>
    );
  }

  return (
    // layout_v2 point 7 (V2-2): on the phone, Next is in the same bar as on 20 (SellBar), pinned in the page column
    // directly above the tab bar: a full-width Next · {total}, and above it the existing reason line while Next
    // is off (“Type an amount first.”, the same words as on wide); no other words are added. No Back and no title
    // row: 15 is the Sell tab's root, the tab is the title (a screen reader still gets the heading “Sell”).
    // This replaces wiring 15 "Done on 15" (Next NOT pinned, at the end of the content).
    <PosPage style={{ paddingTop: 14 }} className={`flex flex-col gap-3 ${BOTTOM_ROW_PAGE}`}>
      <h1 className="sr-only">{t("sell.title")}</h1>
      {/* rules_global.sale_strip_placement 2: the top placement, directly under the header above the inputs. */}
      {topStrip && <div data-sale-strip-top="" className="-mt-[14px]">{topStrip}</div>}
      {/* Wiring 91 (V2): the records note scrolls with the page, above the Items/Amount switch, never in the bar. */}
      {topNote}
      <div className="flex flex-col gap-3">
        {modeSwitch}
        {sellerChip}
        <PosCard className="amount-fit-container rounded-[20px] px-4 py-3 text-right">
          <p className="text-[17px] font-name text-slate-700">{amountLabel}</p>
          <output aria-live="polite" className="amount-fit font-amount-big">{formatGhs(amountPesewas ?? 0)}</output>
        </PosCard>
        {payStep && <p data-items-hint="" className="text-helper font-body text-[#475569]">{itemsHint}</p>}
        <AmountKeypad label={t("sell.enterAmount")} disabled={hasSaleItems} onKey={appendDigit} keyHeight={KEY_HEIGHT_15} />
      </div>
      {/* A disabled button shows its reason (architect, 14 Dec 2026): in the bar, above the full-width Next, as on
          20 (wiring 15 SAME NEXT BAR AS ITEMS). With Next on, the line keeps its height and is empty. */}
      <SellBar
        nextRef={nextRef}
        full
        left={<p id="sell-done-why" className="min-h-4 min-w-0 text-helper font-body leading-tight text-[#475569] line-clamp-2">{nextDisabled ? t("sell.doneWhy") : ""}</p>}
        nextLabel={finishLabel}
        nextDisabled={nextDisabled}
        nextDescribedBy={nextDisabled ? "sell-done-why" : undefined}
        onNext={finish}
        strip={topStrip ? null : strip}
      />
    </PosPage>
  );
}
