import { useEffect, useRef, useState } from "react";
import { Banknote, Check, Smartphone, UserRound } from "lucide-react";
import { recordCashSale } from "../db/sales.js";
import { isSaveOutcomeUnknown, isSaveTimeout } from "../lib/saveAttempt.js";
import { formatGhs, toPesewas } from "../lib/money.js";
import { normalizeSaleItems, saleLineCount, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { AddButton, PaymentTile, PosCard, SplitTrio, PosPage, PosPrimaryButton } from "./PosComponents.jsx";
import { posText as t } from "./i18n.js";
import { useLargeAmountConfirm } from "./LargeAmountConfirm.jsx";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { useBackBlock } from "./browserBack.js";
import { getSellKeyAction } from "./sellKeyboard.js";
import { PHONE_LAYOUT } from "./layout.js";
import { TYPE_WEIGHTS } from "./theme.js";
import LastSaleBox from "./LastSaleBox.jsx";
import { loadLastSaleToday } from "./lastSale.js";
import { getShopState } from "../db/shopState.js";
import { askSellerFirst, switchSeller } from "../sync/sellingAs.js";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";

// Keypad keys on 15: 62px, shorter on short screens (never under 48px; the gaps stay 8px) so that Done
// fits above the bottom bar without scrolling where it can.
const KEY_HEIGHT_15 = "52px";
import { getSplitPaymentParams, payStepCart } from "./routes.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { pesewasToAmountText, pressAmountKey } from "./amountKeypad.js";

// Disabled Split: light dashed border, grey icons and label (no half-faded look).
const SPLIT_DISABLED_CLASS = (disabled) => (disabled ? "border-[#CBD5E1]! text-[#94A3B8]! opacity-100!" : "");

const paymentChoices = [
  { value: "cash", label: "sell.cash", icon: Banknote },
  { value: "momo", label: "sell.momo", icon: Smartphone },
  { value: "credit", label: "sell.owe", icon: UserRound }
];

// Wiring 15: the draft (what is typed, Cash or MoMo, the added items) lives in the route parameters, like the
// split screen, so it is still there when the owner comes back with Back. amountText is the pad as typed.
import SellModeSwitch from "./SellModeSwitch.jsx";

export default function Sell({ params = {}, showModeSwitch = false, onNavigate, onUpdateParams, recordSale = recordCashSale, layout = PHONE_LAYOUT, loadLastSale = loadLastSaleToday }) {
  const [amount, setAmount] = useState(typeof params.amountText === "string"
    ? params.amountText
    : Number.isSafeInteger(params.amountPesewas) && params.amountPesewas > 0
      ? pesewasToAmountText(params.amountPesewas)
      : "");
  const [paymentMethod, setPaymentMethod] = useState(params.paymentMethod === "momo" ? "momo" : "cash");
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const submitLock = useRef(false);
  const saveAttempt = useSaveAttempt();
  const largeAmount = useLargeAmountConfirm();
  const saleItems = normalizeSaleItems(params.saleItems ?? []);
  const amountPesewas = toPesewas(amount);
  const itemTotalPesewas = totalSaleItemsPesewas(saleItems);
  const hasSaleItems = saleItems.length > 0;
  const canSave = Number.isSafeInteger(amountPesewas) && amountPesewas > 0 &&
    (!hasSaleItems || amountPesewas === itemTotalPesewas);
  // SELL AMOUNT RULE: until the amount is above 0 only Cash is active; MoMo, Owe and Split are disabled
  // and no message is shown.
  const hasAmount = Number.isSafeInteger(amountPesewas) && amountPesewas > 0;
  // sell_items_first 7 and 8: items kept from 20 make 15 the pay step. The typed amount is the Other
  // amount line on top of the items; Next and every payment tile carry the whole cart, never the typed
  // amount alone.
  const payStep = hasSaleItems ? null : payStepCart(params, hasAmount ? amountPesewas : 0);
  const payItems = payStep ? payStep.saleItems : saleItems;
  const payPesewas = payStep ? payStep.amountPesewas : amountPesewas;
  const canGoOn = payStep ? Number.isSafeInteger(payPesewas) && payPesewas > 0 : canSave;
  const otherTilesDisabled = (payStep ? !canGoOn : !hasAmount) || busy;
  const splitDisabled = !canGoOn || busy;
  // Shared phone (wiring 15, 87): the chip "Selling as {name}" with Switch; with nobody chosen, Done and
  // Add items ask 87 first (askSellerFirst) and go on once a person is chosen. The draft stays in the
  // params. A phone that is not shared shows nothing of this.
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

  // The amount went back to 0: MoMo goes back to Cash.
  useEffect(() => {
    if (!hasAmount && paymentMethod !== "cash") setPaymentMethod("cash");
  }, [hasAmount, paymentMethod]);

  // Keep the draft in the route parameters (never the save attempt key: a restored screen starts a new one).
  useEffect(() => {
    const pesewas = Number.isSafeInteger(amountPesewas) && amountPesewas > 0 ? amountPesewas : 0;
    if (!onUpdateParams) return;
    if (params.amountText === amount && params.paymentMethod === paymentMethod && params.amountPesewas === pesewas) return;
    // A value that never comes back (the params already held it) stays queued until a later echo retires it.
    if (sentPesewas.current.at(-1) !== pesewas) sentPesewas.current.push(pesewas);
    onUpdateParams({ amountText: amount, paymentMethod, amountPesewas: pesewas });
  }, [amount, paymentMethod]);

  function appendDigit(digit) {
    if (hasSaleItems) return;
    setError("");
    setAmount((current) => pressAmountKey(current, digit));
  }

  async function saveSale(confirmed = false) {
    if (submitLock.current || !canSave) return;
    if (askSellerFirst(() => void saveSale(confirmed))) return;
    // Brief 3.12: a large sale asks first, before the save starts and before the attempt key is used.
    if (!confirmed && largeAmount.guard(amountPesewas, () => void saveSale(true))) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    try {
      // D11: the attempt key follows this content; Try again with the same sale reuses it.
      const content = {
        amountPesewas,
        cashReceivedPesewas: paymentMethod === "cash" ? amountPesewas : 0,
        momoReceivedPesewas: paymentMethod === "momo" ? amountPesewas : 0,
        saleItems
      };
      const transaction = await saveAttempt.run(content, (attemptId) => recordSale({ ...content, attemptId }));
      onNavigate("SaleRecorded", { transaction });
    } catch (saveError) {
      console.error("Could not save the sale.", saveError);
      setError(isSaveOutcomeUnknown(saveError)
        ? ""
        : isSaveTimeout(saveError)
        ? t("sell.saveTimedOut")
        : saveError?.name === "QuotaExceededError"
          ? t("sell.storageFull")
          : t("sell.saveFailed"));
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    function handleKeyboard(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (largeAmount.open) return;
      const action = getSellKeyAction(event);
      if (!action) return;
      // Enter is never passed to a focused pad key: it is Done when Done is enabled, otherwise nothing.
      event.preventDefault();
      if (action.key) appendDigit(action.key);
      else if (action.done && canGoOn && !busy) finish();
    }

    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, [amount, canGoOn, busy, paymentMethod, largeAmount.open, payPesewas]);

  // Done, or on the pay step Next: Review and pay (55) with every line; Done there saves them all.
  function finish() {
    if (!payStep) {
      void saveSale();
      return;
    }
    if (!canGoOn || busy) return;
    onNavigate("ReviewAndPay", { amountPesewas: payPesewas, saleItems: payItems });
  }
  const finishLabel = payStep ? t("sellItems.next", { amount: formatGhs(payPesewas ?? 0) }) : t("sell.done");
  const amountLabel = t(payStep ? "sellItems.otherAmount" : "sell.customerPays");
  const itemsHint = payStep
    ? t(hasAmount ? "sell.itemsAddedOnTop" : "sell.itemsAdded", { count: payStep.count })
    : hasSaleItems ? t("sell.itemsAdded", { count: saleLineCount(saleItems) }) : t("sell.itemsNone");

  // One tap handler per tile, the same on every width.
  function choosePayment(value) {
    if (value !== "cash" && otherTilesDisabled) return;
    if (value === "credit") {
      onNavigate("WhoOwesYou", { amountPesewas: payPesewas, saleItems: payItems, ...(typeof params.creditReason === "string" && { creditReason: params.creditReason }) });
    } else if (value === "momo") {
      // Brief 3.12: a large MoMo amount asks before 61 (before the customer is asked to pay).
      const momo = { amountPesewas: payPesewas, saleItems: payItems };
      if (!largeAmount.guard(payPesewas, () => onNavigate("MoMoChoice", momo), { momo: true })) onNavigate("MoMoChoice", momo);
    } else setPaymentMethod(value);
  }

  function openItems() {
    if (askSellerFirst(openItems)) return;
    onNavigate("SellWithItems", { amountPesewas, saleItems });
  }

  const sellerChip = seller ? (
    <div data-selling-as="" className="flex min-h-[64px] items-center gap-3 rounded-[16px] border-2 border-slate-300 bg-white py-1.5 pl-4 pr-1.5">
      <p className="min-w-0 flex-1 break-words text-[17px] font-name text-[#0F172A]">{t("sell.sellingAs", { name: seller.name })}</p>
      <button type="button" onClick={switchSeller} className="min-h-12 shrink-0 rounded-[14px] border-2 border-[#0F172A] bg-white px-5 text-[17px] font-button text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800">
        {t("sell.switchSeller")}
      </button>
    </div>
  ) : null;
  const modeSwitch = showModeSwitch && !hasSaleItems && !payStep && <SellModeSwitch mode="amount" onChange={openItems} />;

  function openSplit() {
    if (!canGoOn || busy) return;
    // Wiring 16: the parts kept from the last Back on 16 come back if the total still
    // matches; the kept draft is dropped from 15 either way (16 hands it back on Back).
    const splitParams = getSplitPaymentParams(params, payPesewas, payItems);
    if (params.splitDraft) onUpdateParams?.({ splitDraft: undefined });
    onNavigate("SplitPayment", splitParams);
  }

  const notices = (
    <>
      {error && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 text-base font-name text-rose-950">{error}</p>}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void saveSale(true)} />
    </>
  );

  if (layout.wide) {
    // Wide 15 (D2, D15; wide_layout.screens["15 Sell"]): left, the amount and a keypad that fills the
    // height; right, the Items row, How is it paid? as a 2x2 grid of tiles, the quiet Last sale box,
    // then Done pinned at the bottom with one line saying why it is disabled. The same controls,
    // labels, handlers and saved record as the phone; only the layout changes.
    const tileClass = "relative flex min-h-[92px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[18px] px-2 text-[19px] font-button leading-tight disabled:cursor-not-allowed disabled:opacity-50";
    const doneDisabled = !canGoOn || busy;
    return (
      <PosPage wide rail={layout.mode === "rail"} className="flex flex-col gap-5 tabular-nums">
        <h1 className="text-[30px] font-title leading-tight text-[#0F172A]">{t("sell.title")}</h1>
        <div data-sell-wide="" className="grid min-h-0 flex-1 gap-6" style={{ gridTemplateColumns: "minmax(0, 1fr) clamp(300px, 45%, 410px)" }}>
          <div className="flex min-h-0 min-w-0 flex-col gap-3">
            {modeSwitch}
            {sellerChip}
            <section className="amount-fit-container rounded-[20px] border-2 border-slate-300 bg-white px-6 py-4 text-right">
              <p className="text-[17px] font-name text-slate-600">{amountLabel}</p>
              <output aria-live="polite" className="block min-w-0 whitespace-nowrap text-[#0F172A]" style={{ fontSize: "clamp(28px, 11.5cqi, 56px)", fontWeight: TYPE_WEIGHTS.amountBig, lineHeight: 1.15 }}>{formatGhs(amountPesewas ?? 0)}</output>
            </section>
            <AmountKeypad label={t("sell.enterAmount")} disabled={hasSaleItems} onKey={appendDigit} fill maxKeyHeight={layout.mode === "rail" ? 80 : undefined} />
            {!hasSaleItems && <p className="mt-auto text-center text-[15px] font-body text-[#475569]">{t("sell.keyboardHint")}</p>}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <section className="flex flex-col gap-1 rounded-[20px] border-2 border-slate-300 bg-white px-4 py-3.5">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 text-[17px] font-name text-slate-600">{t("sell.items")}</p>
                <AddButton className="w-auto! shrink-0 whitespace-nowrap hover:bg-green-50" onClick={() => openItems()}>
                  {t("sell.addItems")}
                </AddButton>
              </div>
              <p data-items-hint="" className="text-[15px] font-body text-[#475569]">{itemsHint}</p>
            </section>
            <p id="sell-how-paid" className="text-[17px] font-name text-slate-600">{t("review.howPaid")}</p>
            <div role="group" aria-labelledby="sell-how-paid" className="grid grid-cols-2 gap-3">
              {paymentChoices.map(({ value, label, icon: Icon }) => {
                const selected = paymentMethod === value;
                return (
                  <PaymentTile
                    key={value}
                    icon={Icon}
                    iconSize={30}
                    label={t(label)}
                    selected={selected}
                    onClick={() => choosePayment(value)}
                    disabled={value !== "cash" && otherTilesDisabled}
                    className="min-h-[92px] rounded-[18px] px-2 text-[19px]!"
                  />
                );
              })}
              <AddButton plus={false} size="tile" aria-label={t("sell.split")} aria-disabled={splitDisabled || undefined} disabled={splitDisabled} onClick={openSplit} className={`${tileClass} px-2! text-[19px]! hover:bg-green-50 ${SPLIT_DISABLED_CLASS(splitDisabled)}`}>
                <SplitTrio />
                <span className="w-full min-w-0 text-center">{t("sell.split")}</span>
              </AddButton>
            </div>
            <LastSaleBox load={loadLastSale} />
            {notices}
            <div className="mt-auto flex flex-col gap-2 pt-2">
              <PosPrimaryButton type="button" onClick={finish} disabled={doneDisabled} aria-describedby={doneDisabled && !busy ? "sell-done-why" : undefined} className="h-[76px] min-h-0 rounded-[18px] border-0 text-[26px] enabled:hover:bg-emerald-950">
                {!payStep && <Check size={30} aria-hidden="true" />} {busy ? t("sell.saving") : finishLabel}
              </PosPrimaryButton>
              <p id="sell-done-why" className="min-h-[26px] text-center text-[17px] text-slate-600">{doneDisabled && !busy ? t("sell.doneWhy") : ""}</p>
            </div>
          </div>
        </div>
        {largeAmount.dialog}
      </PosPage>
    );
  }

  return (
    // Wiring 15 "Done on 15" (17 Nov 2026, second decision): Done is NOT pinned. It is the last thing in
    // the content, and the page keeps room below it so that, scrolled to the end, Done ends above the
    // fixed bottom bar (PosBottomNav, below lg: 1px line + 6px + 76px + its safe-bottom padding, and the
    // raised Sell circle 22px higher, so 103px) with 8px to spare. Nothing floats over the content.
    <PosPage style={{ paddingTop: 14 }} className="flex flex-col gap-3 pb-[calc(111px+max(0px,env(safe-area-inset-bottom)-1rem))]! lg:max-w-5xl lg:justify-center lg:pb-10!">
      <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(20rem,0.9fr)] lg:items-start lg:gap-6">
        <div className="flex flex-col gap-3">
          {modeSwitch}
          {sellerChip}
          <PosCard className="amount-fit-container rounded-[20px] px-4 py-3 text-right lg:px-6 lg:py-5">
            <p className="text-base font-name text-slate-700 lg:text-lg">{amountLabel}</p>
            <output aria-live="polite" className="amount-fit font-amount-big">{formatGhs(amountPesewas ?? 0)}</output>
          </PosCard>
          {payStep && <p data-items-hint="" className="text-[15px] font-body text-[#475569]">{itemsHint}</p>}
          <AmountKeypad label={t("sell.enterAmount")} disabled={hasSaleItems} onKey={appendDigit} keyHeight={KEY_HEIGHT_15} />
        </div>
        <div className="flex flex-col gap-3 lg:pt-1">
          {/* Wiring 15 "Done on 15" (17 Nov 2026): "+ Add items" is the add look at the compact 44px, the
              one allowed use of the compact size. */}
          <AddButton size="compact" onClick={() => openItems()}>
            {t("sell.addItems")}
          </AddButton>
          <div className="grid gap-1 sm:gap-2 lg:gap-3" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr)" }}>
            {paymentChoices.map(({ value, label, icon: Icon }) => (
              <PaymentTile
                key={value}
                icon={Icon}
                iconSize={22}
                label={t(label)}
                selected={paymentMethod === value}
                onClick={() => choosePayment(value)}
                disabled={value !== "cash" && otherTilesDisabled}
                className="h-16 flex-1 sm:h-20 lg:h-24 lg:rounded-[18px] lg:text-[17px]!"
              />
            ))}
            {/* split_payment_look (21 Nov 2026): Split is the add look (dashed 2px dark green), keeping its
                Cash + MoMo + Owe icon and the tile size of the row; "Split" on the four-tile row. */}
            <AddButton
              plus={false}
              aria-label={t("sell.split")}
              aria-disabled={splitDisabled || undefined}
              disabled={splitDisabled}
              onClick={openSplit}
              className={`h-16 min-h-0! min-w-0 flex-1 flex-col gap-1! overflow-hidden px-1! py-0! text-[15px]! font-button! sm:h-20 lg:h-24 lg:rounded-[18px] lg:px-2! lg:text-[17px]! ${SPLIT_DISABLED_CLASS(splitDisabled)}`}
            >
              <SplitTrio />
              <span className="w-full min-w-0 whitespace-nowrap text-center">Split</span>
            </AddButton>
          </div>
          {error && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 text-base font-name text-rose-950">{error}</p>}
          <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void saveSale(true)} />
          <PosPrimaryButton type="button" onClick={finish} disabled={!canGoOn || busy} className="h-[60px] min-h-0 rounded-[20px] border-0 text-[26px] lg:h-20 lg:text-3xl">
            {!payStep && <Check size={32} aria-hidden="true" />} {busy ? t("sell.saving") : finishLabel}
          </PosPrimaryButton>
        </div>
      </div>
      {largeAmount.dialog}
    </PosPage>
  );
}
