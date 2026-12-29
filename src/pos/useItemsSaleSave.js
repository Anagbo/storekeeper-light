import { useRef, useState } from "react";
import { isSaveOutcomeUnknown, isSaveTimeout } from "../lib/saveAttempt.js";
import { posText as t } from "./startTexts.js";
import { useLargeAmountConfirm } from "./LargeAmountConfirm.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { useBackBlock } from "./browserBack.js";
import { getSplitPaymentParams } from "./routes.js";
import { splitSeedMethod, splitSeedPart } from "./paymentAmount.js";
import { askSellerFirst } from "../sync/sellingAs.js";

// Review and pay (55): the payment choice and the save, shared by phone 55 and the wide D9 screen.
// params are the screen's route params (on D9 only the ones 55 would hold); saleItems and totalPesewas
// are the cart and its total (totalSaleItemsPesewas). Done saves through onSaveSale exactly what 55
// saves; Next opens the MoMo, credit and split screens with the same params as before.
// rules_global.one_path_select_first 2 and 3 (ITEM 26): a tap on Cash, MoMo, Owe or Split only SELECTS it;
// the bottom button continues (continueSale): Done saves for Cash, Next opens 61, 17 or 16 for the others.
export const PAYMENT_CHOICES = ["cash", "momo", "owe", "split"];

// A sale with no real item (no line, or only the typed Other amount line, as a keypad-only sale shows on D9)
// is recorded exactly as the keypad sale always was: NO lines, the amount only (sell_items_first 3;
// one_path_select_first 5 and 9, architect 14 Dec 2026). The same lines go to 61, 17 and 16.
export function recordedSaleItems(cart = []) {
  return cart.some((line) => line.productId !== null && line.productId !== undefined) ? cart : [];
}

// onUpdateCharge: where the choice and the split draft are written. Phone 55 writes the sale-draft store's
// charge draft (patchChargeDraft, layout_v2 point 8); D9 keeps them in 20's route params (onUpdateParams).
export function useItemsSaleSave({ params = {}, saleItems: cart, totalPesewas, onNavigate, onUpdateParams, onUpdateCharge = onUpdateParams, onSaveSale }) {
  const saleItems = recordedSaleItems(cart);
  // The choice is kept (paymentChoice) so Back from 61, 17 or 16, and every trip away, shows it again;
  // Cash by default. Safe to read back: the save refuses anything but Cash (part 4).
  const [paymentMethod, setPaymentMethod] = useState(() => (PAYMENT_CHOICES.includes(params.paymentChoice) ? params.paymentChoice : "cash"));
  // The single method that was selected before Split (ITEM 31): Cash opens 16 with Cash for the whole amount,
  // as 19 does. Null when 55 opens already on Split (Back from 16): 16's kept parts, else the method 16 was
  // seeded with last time (splitSeedMethod in the kept draft), else Cash (ITEM 39).
  const methodBeforeSplit = useRef(paymentMethod === "split" ? null : paymentMethod);
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const saveAttempt = useSaveAttempt();
  const largeAmount = useLargeAmountConfirm();
  // What 61, 17 and 16 receive: 55's params without its own choice (nor whether its sheet is open).
  const { paymentChoice: _choice, chargeOpen: _open, ...forward } = params;

  function continueToCredit() {
    onNavigate("WhoOwesYou", {
      ...forward,
      amountPesewas: totalPesewas,
      saleItems
    });
  }

  function continueToMomo() {
    // Brief 3.12: a large MoMo amount asks before 61 (before the customer is asked to pay). momo.where:
    // this is Next after MoMo on 55 and D9, also for a keypad sale; 15 has no MoMo tile (14 Dec 2026).
    const toMomo = () => onNavigate("MoMoChoice", { ...forward, amountPesewas: totalPesewas, saleItems });
    if (!largeAmount.guard(totalPesewas, toMomo, { momo: true })) toMomo();
  }

  // Select only: nothing navigates and nothing is saved on this tap.
  function choosePayment(value) {
    if (!PAYMENT_CHOICES.includes(value) || busy) return;
    if (value !== "split") methodBeforeSplit.current = value;
    setPaymentMethod(value);
    onUpdateCharge?.({ paymentChoice: value });
  }

  function openSplit() {
    // MOMO16: the parts kept from the last Back on 16 come back while the total is unchanged.
    const splitParams = getSplitPaymentParams(forward, totalPesewas, saleItems, forward);
    // rules_global.split_never_empty (ITEM 39): with no parts built, 16 opens with ONE part for the whole total.
    // MoMo is Customer sends, not confirmed yet, as 19 does; 16 confirms it on 62 at Done before anything is saved.
    if (!splitParams.splitParts?.length && totalPesewas > 0) {
      const method = splitSeedMethod(methodBeforeSplit.current, params.splitDraft?.splitSeedMethod);
      splitParams.splitParts = [splitSeedPart(method, totalPesewas)];
      splitParams.splitSeeded = true;
      splitParams.splitSeedMethod = method;
    }
    if (params.splitDraft) onUpdateCharge?.({ splitDraft: undefined });
    onNavigate("SplitPayment", splitParams);
  }

  // The bottom button (Done for Cash, Next for the others) and Enter on D9.
  function continueSale() {
    if (busy) return;
    if (paymentMethod === "cash") void saveSale();
    else if (paymentMethod === "momo") continueToMomo();
    else if (paymentMethod === "owe") continueToCredit();
    else if (paymentMethod === "split") openSplit();
  }

  // one_path_select_first 4 (ITEM 25): this save records CASH ONLY and refuses any other choice. MoMo is
  // saved only by Received on 62 (or by 16 in a split), an unpaid credit only by 18 or 19.
  // submitLock: a second tap in the same frame (before busy is set) never starts a second save.
  async function saveSale(confirmed = false) {
    if (busy || submitLock.current || paymentMethod !== "cash") return;
    if (askSellerFirst(() => void saveSale(confirmed))) return;
    // Brief 3.12: a large sale asks first, before the save starts and before the attempt key is used.
    if (!confirmed && largeAmount.guard(totalPesewas, () => void saveSale(true))) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    try {
      const content = {
        amountPesewas: totalPesewas,
        cashReceivedPesewas: totalPesewas,
        momoReceivedPesewas: 0,
        saleItems
      };
      await saveAttempt.run(content, (attemptId) => onSaveSale({ ...content, attemptId }));
    } catch (saveError) {
      console.error("Could not save the reviewed sale.", saveError);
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

  return { paymentMethod, choosePayment, continueSale, saveSale, busy, error, largeAmount, saveAttempt };
}
