import { useEffect, useRef } from "react";
import { Banknote, Check, Smartphone, UserRound } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { totalSaleItemsPesewas } from "../lib/saleItems.js";
import { useLineLevelTag } from "./lineLevelTag.jsx";
import { getCart } from "./SellItemsParts.jsx";
import { AddButton, PaymentTile, PosCard, PosPage, PosPrimaryButton, SplitIcons, PosBottomRow, BOTTOM_ROW_PAGE } from "./PosComponents.jsx";
import { ScreenHeader, SectionHeading, SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { useLayoutContext } from "./layout.js";
import { posText as t } from "./startTexts.js";
import { useItemsSaleSave } from "./useItemsSaleSave.js";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import { formatQuantity } from "../lib/quantity.js";
import { overStockLine, useStockOf } from "./useStockOf.js";
import { chargeDraft, patchChargeDraft, useSaleDraft } from "./saleDraft.js";

const paymentChoices = [
  { value: "cash", label: "sell.cash", icon: Banknote },
  { value: "momo", label: "sell.momo", icon: Smartphone },
  { value: "owe", label: "sell.owe", icon: UserRound }
];

// sheet: the phone presentation (layout_v2 point 8 step b); without it the page (as drawn before V2-3).
export default function ReviewAndPay({ params: routeParams = {}, sheet = false, onBack, onNavigate, onUpdateParams, onSaveSale }) {
  const titleRef = useRef(null);
  // The sheet takes focus when it opens (also when it opens again on Back from 61, 17 or 16), and the store
  // notes it is open (chargeOpen), so a trip away brings it back over Sell.
  useEffect(() => {
    if (!sheet) return;
    patchChargeDraft({ chargeOpen: true });
    titleRef.current?.focus?.({ preventScroll: true });
  }, []);
  // layout_v2 point 8 step a: the cart and total are the route's (what Next sent); the payment choice, the split
  // draft and the credit reason are the sale-draft store's charge draft, read and written here.
  const charge = chargeDraft(useSaleDraft());
  const params = { ...routeParams, ...charge };
  // one_path_select_first 5 (ITEM 27): a keypad-only sale comes with saleItems [] and amountPesewas. 55 shows
  // ONE typed-amount row (the Other amount line, built by getCart from the amount, as 20 shows it) and the
  // total is that amount; the sale itself stays without lines (recordedSaleItems).
  const saleItems = getCart(params);
  const totalPesewas = totalSaleItemsPesewas(saleItems);
  const { paymentMethod, choosePayment, continueSale, saveSale, busy, error, largeAmount, saveAttempt } = useItemsSaleSave({ params, saleItems, totalPesewas, onNavigate, onUpdateParams, onUpdateCharge: patchChargeDraft, onSaveSale });
  const products = useStockOf(saleItems.map((item) => item.productId));
  const overStock = (item) => overStockLine(products.find((product) => product.id === item.productId), item.quantityMilli);
  const levelTag = useLineLevelTag();

  // rules_global.back_button.bottom_rule (14 Dec 2026): on the phone Back is in the bottom row beside the
  // main button (PosBottomRow); wide layouts keep Back in the header.
  const { wide } = useLayoutContext();
  const mainButton = (
    <PosPrimaryButton type="button" disabled={busy} onClick={continueSale} className={`${wide ? "h-[68px]" : "h-14"} min-h-0 rounded-[20px] text-2xl`}>
      {busy ? t("sell.saving") : paymentMethod === "cash" ? <><Check size={28} aria-hidden="true" />{t("sell.done")}</> : t("credit.next")}
    </PosPrimaryButton>
  );

  const body = (
    <>
      <PosCard readOnly className="space-y-2">
        {saleItems.map((item) => (
          <div key={item.productId === null ? "other-amount" : item.productId} className="flex justify-between gap-3 text-lg">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-name">{item.name} × {formatQuantity(item.quantityMilli, item.unit)}</span>
              {levelTag(item)}
              {item.subtitle && <span className="block text-helper font-body text-[#475569]">{item.subtitle}</span>}
              {overStock(item) && <span data-over-stock="" className="block text-[17px] font-body text-status-brown">{overStock(item)}</span>}
            </span>
            {/* Wiring 55 "Amounts on Review and pay" (16 Nov 2026): every line amount keeps GH₵. */}
            <strong className="shrink-0 whitespace-nowrap font-amount">{formatGhs(item.total_amount)}</strong>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t-2 border-dashed border-edge-dim pt-2 text-xl">
          <strong className="font-name">{t("review.total")}</strong>
          <strong className="font-amount">{formatGhs(totalPesewas)}</strong>
        </div>
      </PosCard>

      <SectionHeading>{t("review.howPaid")}</SectionHeading>
      <div className="grid grid-cols-3 gap-2">
        {paymentChoices.map(({ value, label, icon: Icon }) => (
          <PaymentTile
            key={value}
            icon={Icon}
            iconSize={28}
            label={t(label)}
            selected={paymentMethod === value}
            onClick={() => choosePayment(value)}
            className="min-h-[76px] rounded-[18px] px-2 text-[17px]!"
          />
        ))}
      </div>
      {/* split_payment_look (21 Nov 2026): Split is the add look (dashed 2px dark green), keeping its
          Cash + MoMo + Owe icon. On 55 it is a full-width button under the three tiles, so the full label fits.
          one_path_select_first 2 (ITEM 26): it only selects; selected it adds the mint fill and the tick, still dashed. */}
      <AddButton
        plus={false}
        pressed={paymentMethod === "split"}
        aria-label={t("review.split")}
        data-split-55=""
        onClick={() => choosePayment("split")}
        className={`relative min-h-[68px]! w-full ${paymentMethod === "split" ? "bg-light!" : ""}`}
      >
        <SplitIcons withOwe size={18} /> {t("review.split")}
      </AddButton>

      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {/* one_path_select_first 4 (ITEM 25): the “not sure it saved” notice with Try again, as on 15. */}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void saveSale(true)} />
    </>
  );

  // layout_v2 point 8 step b (V2-3): on the phone 55 is a sheet over Sell (PosApp draws Sell below it, dimmed and
  // inert), like the sale sheet: rounded top, white, at most 85% of the screen; the body scrolls and the row with
  // the main button (56px, full width) stays pinned at its foot. It has an X, so no Back (rules_global.sheet_no_back,
  // 27 Dec 2026): the X, the phone's back and the dim area close it (all three run onBack, 55's way back); nothing to
  // drag. A dialog named by its title (today's word), with focus moved into it. It sits under the header (the sync status and the account button stay reachable) and covers the tab bar
  // and the Sell bar. Same body and the same useItemsSaleSave as the page.
  if (sheet) {
    return (
      <>
        <div data-charge-dim="" aria-hidden="true" className="fixed inset-0 z-20 bg-slate-950/60" onClick={busy ? undefined : onBack} />
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="charge-sheet-title"
          data-charge-sheet=""
          className={`fixed inset-x-0 bottom-0 z-[25] flex max-h-[85dvh] min-w-0 flex-col ${SHEET_EDGE} bg-white shadow-2xl`}
        >
          <SheetHandle />
          <div data-charge-body="" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-3 pt-4">
            <SheetHeader title={t("review.title")} titleId="charge-sheet-title" titleRef={titleRef} onClose={onBack} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
            {body}
          </div>
          {/* one_path_select_first 3: Done (check icon) saves for Cash; Next (saves nothing) for MoMo, Owe and Split. */}
          <div data-charge-row="" className="border-t border-edge bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-2">
            <PosBottomRow inBar noBack>{mainButton}</PosBottomRow>
          </div>
        </section>
        {largeAmount.dialog}
      </>
    );
  }

  return (
    <PosPage className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("review.title")} onBack={wide ? onBack : undefined} backProps={{ disabled: busy }} />
      {body}
      <div className="flex-1" />
      {/* one_path_select_first 3: Done (check icon) saves for Cash; Next (saves nothing) for MoMo, Owe and Split. */}
      {wide ? mainButton : <PosBottomRow onBack={onBack} backProps={{ disabled: busy }}>{mainButton}</PosBottomRow>}
      {largeAmount.dialog}
    </PosPage>
  );
}
