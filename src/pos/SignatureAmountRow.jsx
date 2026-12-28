import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { setPreference } from "../db/preferences.js";
import { formatGhs } from "../lib/formatGhs.js";
import { amountTextToPesewas, pesewasToAmountText } from "./amountKeypad.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import MoneyField from "./MoneyField.jsx";
import { LockSheet } from "./OwnerLock.jsx";
import { PosPrimaryButton } from "./PosComponents.jsx";
import { SheetHeader } from "./ScreenHeader.jsx";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import { useWideDialogs } from "./WideDialog.jsx";

const TITLE_ID = "settings-signature-amount-title";

// The sheet of the row: the amount, its helper line, Save and close. An empty field is saved as 0 (never ask).
function SignatureAmountSheet({ amountPesewas, onClose }) {
  const wide = useWideDialogs();
  const [text, setText] = useState(() => pesewasToAmountText(amountPesewas));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveRef = useRef(null);
  const close = () => { if (!busy) onClose(); };
  useBackHandler(true, close);
  useBackBlock(busy);
  useShowAboveKeyboard(saveRef, "signature-amount");

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const typed = amountTextToPesewas(text);
    // Nothing changed: nothing is written, so a shop on the default does not get it as its own value.
    if (typed === amountPesewas) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await setPreference("signatureThresholdPesewas", typed);
      onClose();
    } catch (error) {
      console.error("Could not save the signature amount.", error);
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <LockSheet titleId={TITLE_ID} mark="data-signature-amount-sheet" onClose={close}>
      <form data-signature-amount-form="" onSubmit={(event) => void submit(event)} noValidate className="flex min-w-0 flex-col gap-3">
        <SheetHeader title={t("settings.signatureAmount")} titleId={TITLE_ID} onClose={close} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        <label className="block">
          <MoneyField label={t("settings.signatureAmount")} value={text} onValue={(next) => { setText(next); setFailed(false); }} disabled={busy} autoFocus aria-describedby="settings-signature-amount-help" boxClassName="h-14 w-full rounded-xl border border-slate-500 px-3" textClassName="text-lg font-input" />
        </label>
        <p id="settings-signature-amount-help" className="text-helper font-body text-[#475569]">{t("settings.signatureAmountHelp")}</p>
        {failed && <p role="alert" className="rounded-xl bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("settings.signatureAmountSaveFailed")}</p>}
        <div ref={saveRef} className="flex scroll-mb-4 justify-end">
          <PosPrimaryButton type="submit" data-signature-amount-save="" disabled={busy} className={wide ? "max-w-60" : ""}>{t("settings.save")}</PosPrimaryButton>
        </div>
      </form>
    </LockSheet>
  );
}

// 47 Settings, Preferences, owner only: the amount from which a new credit asks for a signature. amountPesewas
// (signatureThresholdOf the shop record, read live by the page): the one in force, the default until one is
// saved. 0 asks never and reads as Never. The whole row opens the sheet.
export default function SignatureAmountRow({ amountPesewas, wide = false }) {
  const [open, setOpen] = useState(false);
  const rowRef = useRef(null);
  function close() {
    setOpen(false);
    rowRef.current?.focus?.();
  }
  return (
    <div data-signature-amount-row="">
      <button ref={rowRef} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`flex min-h-14 w-full min-w-0 items-center justify-between gap-x-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring ${wide ? "py-2" : "px-4 py-3"}`}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span data-row-name="" className={`break-words font-name ${wide ? "text-[19px]" : "text-lg"}`}>{t("settings.signatureAmount")}</span>
          <span data-row-hint="" className="break-words text-helper font-body leading-snug text-[#475569]">{t("settings.signatureAmountHint")}</span>
        </span>
        {/* The amount and the arrow of a row that opens something (as MoMo payments) stay together. */}
        <span className="flex shrink-0 items-center gap-3">
          <span data-signature-amount-value="" className="text-lg font-amount tabular-nums text-[#0F172A]">{amountPesewas > 0 ? formatGhs(amountPesewas) : t("settings.signatureAmountNever")}</span>
          <ChevronRight data-row-arrow="" size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
        </span>
      </button>
      {open && <SignatureAmountSheet amountPesewas={amountPesewas} onClose={close} />}
    </div>
  );
}
