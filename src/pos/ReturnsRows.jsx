import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { updateShopFields } from "../db/shops.js";
import { cleanQuantityText, parseQuantityMilli } from "../lib/quantity.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { QuantityInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { LockSheet } from "./OwnerLock.jsx";
import { PosPrimaryButton } from "./PosComponents.jsx";
import { SheetHeader } from "./ScreenHeader.jsx";
import SwitchRow from "./SwitchRow.jsx";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import { useWideDialogs } from "./WideDialog.jsx";

const TITLE_ID = "settings-returns-days-title";
export const MOST_RETURNS_DAYS = 365;

// The typed days as a whole number from 1 to 365, else null.
export function returnsDaysOf(text) {
  const days = (parseQuantityMilli(text) ?? 0) / 1000;
  return days >= 1 && days <= MOST_RETURNS_DAYS ? days : null;
}

// The sheet of the number, as that of Signature amount. A wrong number cannot be saved: Save is off until it is right.
function DaysSheet({ days, onClose }) {
  const wide = useWideDialogs();
  const [text, setText] = useState(() => String(days));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveRef = useRef(null);
  const typed = returnsDaysOf(text);
  const close = () => { if (!busy) onClose(); };
  useBackHandler(true, close);
  useBackBlock(busy);
  useShowAboveKeyboard(saveRef, "returns-days");

  async function submit(event) {
    event.preventDefault();
    if (busy || typed === null) return;
    // Nothing changed: nothing is written, so a shop on the default does not get it as its own value.
    if (typed === days) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await updateShopFields({ returnsDays: typed });
      onClose();
    } catch (error) {
      console.error("Could not save the days to allow returns.", error);
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <LockSheet titleId={TITLE_ID} mark="data-returns-days-sheet" onClose={close}>
      <form data-returns-days-form="" onSubmit={(event) => void submit(event)} noValidate className="flex min-w-0 flex-col gap-3">
        <SheetHeader title={t("settings.returnsDays")} titleId={TITLE_ID} onClose={close} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        <QuantityInput autoFocus aria-label={t("settings.returnsDays")} aria-describedby="settings-returns-days-help" disabled={busy} value={text} onFocus={(event) => event.target.select?.()} onChange={(event) => { setText(cleanQuantityText(event.target.value)); setFailed(false); }} className="h-14 w-full min-w-0 rounded-xl border border-slate-500 px-3 text-lg font-input tabular-nums" />
        <p id="settings-returns-days-help" className="text-helper font-body text-[#475569]">{t("settings.returnsDaysHelp")}</p>
        {failed && <p role="alert" className="rounded-xl bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("settings.saveFailed")}</p>}
        <div ref={saveRef} className="flex scroll-mb-4 justify-end">
          <PosPrimaryButton type="submit" data-returns-days-save="" disabled={busy || typed === null} className={wide ? "max-w-60" : ""}>{t("settings.save")}</PosPrimaryButton>
        </div>
      </form>
    </LockSheet>
  );
}

// 47 Settings, Preferences, the owner only: whether salespersons can record returns, and for how many days. settings:
// useReturnsSettings, read live by the page. Both are fields of the shop's record, saved as “Salespersons must add items”.
export default function ReturnsRows({ settings, wide = false, onError }) {
  const [open, setOpen] = useState(false);
  const rowRef = useRef(null);
  function close() {
    setOpen(false);
    rowRef.current?.focus?.();
  }
  return (
    <>
      <SwitchRow wide={wide} id="settings-returns-allowed"
        label={t("settings.returnsAllowed")} helper={t("settings.returnsAllowedHelp")}
        checked={settings.returnsSalespersonsAllowed} onChange={(event) => {
          onError("");
          return updateShopFields({ returnsSalespersonsAllowed: event.target.checked }).catch(() => onError(t("settings.saveFailed")));
        }} />
      <div data-returns-days-row="">
        <button ref={rowRef} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`flex min-h-14 w-full min-w-0 items-center justify-between gap-x-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring ${wide ? "py-2" : "px-4 py-3"}`}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span data-row-name="" className={`break-words font-name ${wide ? "text-[19px]" : "text-lg"}`}>{t("settings.returnsDays")}</span>
            <span data-row-hint="" className="break-words text-helper font-body leading-snug text-[#475569]">{t("settings.returnsDaysHelp")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-3">
            <span data-returns-days-value="" className="text-lg font-amount tabular-nums text-[#0F172A]">{settings.returnsDays}</span>
            <ChevronRight data-row-arrow="" size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
          </span>
        </button>
        {open && <DaysSheet days={settings.returnsDays} onClose={close} />}
      </div>
    </>
  );
}
