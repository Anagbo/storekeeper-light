import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronRight, X } from "lucide-react";
import { posText as t } from "./i18n.js";
import DateField from "./DateField.jsx";
import { customRangeProblem, localDayKey, parseLocalDay } from "./myMoneyPeriod.js";
import { CHIP_FRAME, PosPrimaryButton, TickBadge, VIEW_SELECTED_LOOK } from "./PosComponents.jsx";
import { SECONDARY_TINT } from "./softTile.js";

// Wiring 33 CUSTOM DATE RANGE (7 Dec 2026): the quiet "Other dates" row under the three period buttons,
// the sheet it opens (bottom sheet on the phone, small dialog on wide) and the chip with the dates and
// an X shown above the buttons while a range is showing.

export const QUICK_RANGES = [["yesterday", "money.yesterday"], ["lastWeek", "money.lastWeek"], ["lastMonth", "money.lastMonth"]];

const PROBLEM_LINES = { missing: "money.rangeMissing", future: "money.rangeFuture", order: "money.rangeOrder", tooLong: "money.rangeTooLong" };
const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800";

// A text row, 48px high, no button outline. Also the Show as a list row of Sold each day.
export const TEXT_ROW = `flex h-12 min-w-0 items-center gap-2 rounded-[14px] px-1 text-left text-[17px] font-name text-[#0F172A] ${FOCUS_RING}`;

// The text row with a calendar icon, label and chevron.
export function OtherDatesRow({ onOpen, className = "" }) {
  return (
    <button type="button" data-other-dates="" onClick={onOpen} aria-haspopup="dialog" className={`${TEXT_ROW} ${className}`}>
      <CalendarDays size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
      <span className="min-w-0 flex-1">{t("money.otherDates")}</span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
    </button>
  );
}

// The text size of the three period buttons; the range chip uses the same.
export const PERIOD_TEXT = "text-base tracking-tight";

// The dates of the range showing, and an X (48px) that returns to the period before it. Shown as selected
// exactly like a selected period button (changed 14 Dec 2026): the same selected look and frame, the same
// height (48px phone, 52px from sm) and text; the X is white. On the phone the 48px X reaches over the 2px
// border (same colour as the fill) so the chip stays 48px like Today.
export function RangeChip({ dates, onClear, className = "" }) {
  return (
    <div data-range-chip="" className={`flex min-h-12 min-w-0 items-center gap-1 self-start pl-3 sm:min-h-[52px] ${CHIP_FRAME} ${VIEW_SELECTED_LOOK} ${PERIOD_TEXT} ${className}`}>
      <TickBadge data-range-tick="" />
      <span className="min-w-0 break-words" aria-label={t("money.showingDates", { dates })}>{dates}</span>
      <button type="button" data-clear-range="" onClick={onClear} aria-label={t("money.clearRange", { dates })} className={`-my-0.5 -mr-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] text-[#0F172A] sm:my-0 sm:mr-0 ${FOCUS_RING}`}>
        <X size={22} aria-hidden="true" />
      </button>
    </div>
  );
}

// onChoose(kind, custom): a quick row ("yesterday", "lastWeek", "lastMonth") or "custom" with {from, to}.
export function OtherDatesSheet({ wide = false, now = new Date(), onChoose, onClose }) {
  const [picking, setPicking] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tried, setTried] = useState(false);
  const firstRef = useRef(null);
  const today = localDayKey(now);
  const problem = customRangeProblem(from, to, now);
  // A wrong pick shows its line at once; empty fields only after Show these dates is pressed.
  const line = problem && (tried || problem !== "missing") ? t(PROBLEM_LINES[problem]) : "";

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    firstRef.current?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  function show() {
    setTried(true);
    if (!problem) onChoose("custom", { from, to });
  }

  // From can be no later than To (or today); To no earlier than From and no later than today.
  const fromMax = to && parseLocalDay(to) && to < today ? to : today;
  // Soft look run 3 (rules_global.visual_system point 2): the quick-range rows are tappable, so the tint (a
  // transparent 2px frame keeps their size); the sheet's edge is the 1px #E2E8F0 hairline.
  const rowClass = `flex min-h-14 w-full items-center justify-between gap-2 rounded-[14px] border-2 border-transparent ${SECONDARY_TINT} px-4 text-left text-[18px] font-name ${FOCUS_RING}`;
  const fieldClass = "h-12 w-full rounded-2xl border border-slate-500 px-3 text-lg font-input";

  return (
    <div data-other-dates-sheet="" className={`fixed inset-0 z-50 flex justify-center bg-slate-950/60 ${wide ? "items-center p-4" : "items-end"}`} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="other-dates-title"
        onKeyDown={handleKeyDown}
        className={`safe-bottom flex max-h-full w-full min-w-0 flex-col gap-3 overflow-y-auto bg-white p-5 shadow-2xl ${wide ? "max-w-[440px] rounded-[28px] border border-[#E2E8F0]" : "rounded-t-[28px] border-t border-[#E2E8F0]"}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="other-dates-title" className="text-[22px] font-title leading-tight text-slate-950">{t("money.otherDatesTitle")}</h2>
          <button type="button" onClick={onClose} aria-label={t("money.closeOtherDates")} className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] text-[#0F172A] ${FOCUS_RING}`}>
            <X size={24} aria-hidden="true" />
          </button>
        </div>
        {QUICK_RANGES.map(([kind, label], index) => (
          <button key={kind} ref={index === 0 ? firstRef : undefined} type="button" data-quick-range={kind} onClick={() => onChoose(kind)} className={rowClass}>
            <span className="min-w-0">{t(label)}</span>
          </button>
        ))}
        <button type="button" data-pick-dates="" aria-expanded={picking} onClick={() => setPicking((open) => !open)} className={rowClass}>
          <span className="min-w-0">{t("money.pickDates")}</span>
          <ChevronRight size={22} aria-hidden="true" className={`shrink-0 text-[#475569] transition-transform ${picking ? "rotate-90" : ""}`} />
        </button>
        {picking && (
          <div data-pick-fields="" className="flex min-w-0 flex-col gap-3">
            <div className={`grid min-w-0 gap-2 ${wide ? "grid-cols-2" : "grid-cols-1"}`}>
              <label className="block min-w-0">
                <span className="mb-1 block text-lg font-name">{t("money.from")}</span>
                <DateField data-range-from="" max={fromMax} value={from} aria-describedby={line ? "range-problem" : undefined} onChange={(event) => setFrom(event.target.value)} className={fieldClass} />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-lg font-name">{t("money.to")}</span>
                <DateField data-range-to="" min={from || undefined} max={today} value={to} aria-describedby={line ? "range-problem" : undefined} onChange={(event) => setTo(event.target.value)} className={fieldClass} />
              </label>
            </div>
            {line && <p id="range-problem" role="alert" className="text-[17px] font-name leading-snug text-rose-900">{line}</p>}
            <PosPrimaryButton type="button" data-show-dates="" onClick={show} className={wide ? "max-w-[240px]" : ""}>{t("money.showTheseDates")}</PosPrimaryButton>
          </div>
        )}
      </section>
    </div>
  );
}
