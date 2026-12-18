import { Banknote, Check, Smartphone, UserRound } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { totalSaleItemsPesewas } from "../lib/saleItems.js";
import { getCart } from "./SellItemsParts.jsx";
import { AddButton, PaymentTile, PosCard, PosPage, PosPrimaryButton, SplitIcons, PosBackButton, PosBottomRow, BOTTOM_ROW_PAGE, TickBadge } from "./PosComponents.jsx";
import { useLayoutContext } from "./layout.js";
import { posText as t } from "./i18n.js";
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

export default function ReviewAndPay({ params: routeParams = {}, onBack, onNavigate, onUpdateParams, onSaveSale }) {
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

  // rules_global.back_button.bottom_rule (14 Dec 2026): on the phone Back is in the bottom row beside the
  // main button (PosBottomRow); wide layouts keep Back beside the title.
  const { wide } = useLayoutContext();
  const title = <h1 className="text-2xl font-title">{t("review.title")}</h1>;
  const mainButton = (
    <PosPrimaryButton type="button" disabled={busy} onClick={continueSale} className={`${wide ? "h-[68px]" : "h-14"} min-h-0 rounded-[20px] text-2xl`}>
      {busy ? t("sell.saving") : paymentMethod === "cash" ? <><Check size={28} aria-hidden="true" />{t("sell.done")}</> : t("credit.next")}
    </PosPrimaryButton>
  );

  return (
    <PosPage className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      {wide ? (
        <div className="flex items-center gap-3">
          <PosBackButton onClick={onBack} disabled={busy} />
          {title}
        </div>
      ) : title}

      <PosCard readOnly className="space-y-2">
        {saleItems.map((item) => (
          <div key={item.productId === null ? "other-amount" : item.productId} className="flex justify-between gap-3 text-lg">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-name">{item.name} × {formatQuantity(item.quantityMilli, item.unit)}</span>
              {item.subtitle && <span className="block text-sm text-slate-700">{item.subtitle}</span>}
              {overStock(item) && <span data-over-stock="" className="block text-[15px] font-body text-[#92400E]">{overStock(item)}</span>}
            </span>
            {/* Wiring 55 "Amounts on Review and pay" (16 Nov 2026): every line amount keeps GH₵. */}
            <strong className="shrink-0 whitespace-nowrap font-amount">{formatGhs(item.total_amount)}</strong>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t-2 border-dashed border-slate-400 pt-2 text-xl">
          <strong className="font-name">{t("review.total")}</strong>
          <strong className="font-amount">{formatGhs(totalPesewas)}</strong>
        </div>
      </PosCard>

      <h2 className="text-xl font-name">{t("review.howPaid")}</h2>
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
        className={`relative min-h-[68px]! w-full ${paymentMethod === "split" ? "bg-[#D1FAE5]!" : ""}`}
      >
        {paymentMethod === "split" && <TickBadge data-tile-tick="" className="absolute right-1 top-1" />}
        <SplitIcons withOwe size={18} /> {t("review.split")}
      </AddButton>

      {error && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 font-name text-rose-950">{error}</p>}
      {/* one_path_select_first 4 (ITEM 25): the “not sure it saved” notice with Try again, as on 15. */}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void saveSale(true)} />
      <div className="flex-1" />
      {/* one_path_select_first 3: Done (check icon) saves for Cash; Next (saves nothing) for MoMo, Owe and Split. */}
      {wide ? mainButton : <PosBottomRow onBack={onBack} backProps={{ disabled: busy }}>{mainButton}</PosBottomRow>}
      {largeAmount.dialog}
    </PosPage>
  );
}
