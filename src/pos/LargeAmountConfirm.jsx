import { useEffect, useRef, useState } from "react";
import { formatGhs } from "../lib/money.js";
import { posText as t } from "./startTexts.js";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { QUESTION_EDGE } from "./softTile.js";
import { getLargeAmountLimitPesewas, isLargeAmount, largeAmountLimitOf } from "./largeAmount.js";
import { getShopRecord } from "../db/shops.js";
import { useBackHandler } from "./browserBack.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Brief 3.12. One hook per screen that saves a sale:
//   if (largeAmount.guard(totalPesewas, () => void save(true))) return;
// A MoMo amount that is about to go to 61 asks with { momo: true } ("This MoMo payment is ...").
// guard() returns false when the amount is not above the limit (the save goes on as usual) and
// true when it opened the dialog (the caller stops). It runs before the save starts, so the save
// attempt key and the double-tap guards are not touched. Change amount closes the dialog and the
// screen keeps everything; Yes, save runs the continuation once.
export function useLargeAmountConfirm() {
  const [pending, setPending] = useState(null);
  // The shop's limit (1H-2: a field of the shop record); the build value until it is read.
  const [limitPesewas, setLimitPesewas] = useState(getLargeAmountLimitPesewas);
  useEffect(() => {
    let active = true;
    getShopRecord()
      .then((shop) => { if (active) setLimitPesewas(largeAmountLimitOf(shop)); })
      .catch((error) => console.error("Could not load the large-amount limit.", error));
    return () => { active = false; };
  }, []);
  // A ref as well as the state, so a second tap in the same frame sees the first one.
  const pendingRef = useRef(null);

  // A back press with the dialog open is Change amount: it closes, nothing is confirmed.
  useBackHandler(pending !== null, () => change());

  function guard(totalPesewas, proceed, { momo = false } = {}) {
    if (!isLargeAmount(totalPesewas, limitPesewas)) return false;
    if (pendingRef.current) return true;
    pendingRef.current = { totalPesewas, proceed, momo };
    setPending(pendingRef.current);
    return true;
  }

  function change() {
    pendingRef.current = null;
    setPending(null);
  }

  function confirm() {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    current.proceed();
  }

  return {
    guard,
    open: pending !== null,
    dialog: pending ? <LargeAmountDialog amountPesewas={pending.totalPesewas} momo={pending.momo} onChange={change} onConfirm={confirm} /> : null
  };
}

function LargeAmountDialog({ amountPesewas, momo = false, onChange, onConfirm }) {
  const changeRef = useRef(null);
  const confirmRef = useRef(null);
  const wideDialog = useWideDialogs();

  // Focus starts on Change amount (the safe choice) and goes back to where it was on close (on wide
  // the WideDialog does both).
  useEffect(() => {
    if (wideDialog || typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    changeRef.current?.focus();
    return () => { if (opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onChange();
    } else if (event.key === "Tab") {
      // Keep Tab inside the two choices while the dialog is open.
      event.preventDefault();
      const goingBack = Boolean(event.shiftKey);
      const active = typeof document === "undefined" ? null : document.activeElement;
      const onChangeButton = active === changeRef.current;
      (onChangeButton !== goingBack ? confirmRef : changeRef).current?.focus();
    }
  }

  const body = (
    <>
        <CardTitle as="h2" id="large-amount-title">{t("largeAmount.title")}</CardTitle>
        <p id="large-amount-body" className="text-lg font-body text-slate-900">{t(momo ? "largeAmount.momoBody" : "largeAmount.body", { amount: formatGhs(amountPesewas) })}</p>
        {/* open_text_sweep (17 Nov 2026): the shared main and other buttons, kept 60px. */}
        <PosPrimaryButton ref={changeRef} type="button" autoFocus onClick={onChange} className="min-h-[60px]!">
          {t("largeAmount.change")}
        </PosPrimaryButton>
        <PosSecondaryButton ref={confirmRef} type="button" onClick={onConfirm} className="min-h-[60px]! w-full">
          {t("largeAmount.save")}
        </PosSecondaryButton>
    </>
  );
  // wide_layout.page_types.dialog: on wide the shared WideDialog; Escape and a scrim click are Change amount.
  if (wideDialog) {
    return (
      <WideDialog role="alertdialog" labelledBy="large-amount-title" describedBy="large-amount-body" onClose={onChange}>
        <div className="flex flex-col gap-3">{body}</div>
      </WideDialog>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 sm:items-center">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="large-amount-title"
        aria-describedby="large-amount-body"
        onKeyDown={handleKeyDown}
        className={`safe-bottom flex w-full max-w-md flex-col gap-3 ${QUESTION_EDGE} bg-white p-5 shadow-2xl`}
      >
        {body}
      </section>
    </div>
  );
}
