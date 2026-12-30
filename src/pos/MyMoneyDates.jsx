import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronRight, X } from "lucide-react";
import { formatDayMonthRange } from "../lib/formatDate.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import DateField from "./DateField.jsx";
import { buildMyMoneyPeriod, customRangeProblem, localDayKey, parseLocalDay } from "./myMoneyPeriod.js";
import { CHIP_FRAME, CHIP_TICK, ChoiceChip, PosPrimaryButton, TickBadge, VIEW_SELECTED_LOOK } from "./PosComponents.jsx";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SECONDARY_TINT, SHEET_EDGE } from "./softTile.js";

// Wiring 33 CUSTOM DATE RANGE (7 Dec 2026): the quiet "Other dates" row under the three period buttons,
// the sheet it opens (bottom sheet on the phone, small dialog on wide) and the chip with the dates and
// an X shown above the buttons while a range is showing.

export const QUICK_RANGES = [["yesterday", "money.yesterday"], ["lastWeek", "money.lastWeek"], ["lastMonth", "money.lastMonth"]];

const PROBLEM_LINES = { missing: "money.rangeMissing", future: "money.rangeFuture", order: "money.rangeOrder", tooLong: "money.rangeTooLong" };
const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";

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
export const PERIOD_TEXT = "text-[17px] tracking-tight";

// The dates of the range showing, and an X (48px) that returns to the period before it. Shown as selected
// exactly like a selected period button (changed 14 Dec 2026): the same selected look and frame, the same
// height (48px phone, 52px from sm) and text, and the tick of every chip in its corner (over the X's empty edge). On
// the phone the 48px X reaches over the 1px border so the chip stays 48px like Today.
export function RangeChip({ dates, onClear, className = "" }) {
  return (
    <div data-range-chip="" className={`relative flex min-h-12 min-w-0 items-center gap-1 self-start pl-3 sm:min-h-[52px] ${CHIP_FRAME} ${VIEW_SELECTED_LOOK} ${PERIOD_TEXT} ${className}`}>
      <TickBadge data-range-tick="" className={CHIP_TICK} />
      <span className="min-w-0 break-words" aria-label={t("money.showingDates", { dates })}>{dates}</span>
      <button type="button" data-clear-range="" onClick={onClear} aria-label={t("money.clearRange", { dates })} className={`-my-px -mr-px flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] text-[#0F172A] sm:my-0 sm:mr-0 ${FOCUS_RING}`}>
        <X size={22} aria-hidden="true" />
      </button>
    </div>
  );
}

export const MY_MONEY_PERIODS = [["day", "money.today"], ["week", "money.thisWeek"], ["month", "money.thisMonth"]];
const isButton = (kind) => MY_MONEY_PERIODS.some(([value]) => value === kind);

// A choice handed over in the route parameters (moneyChoice), otherwise Today.
export function startChoiceOf(params) {
  const kind = params?.moneyChoice?.kind;
  return typeof kind === "string" && kind ? params.moneyChoice : { kind: "day" };
}

// The period showing (My money, How my stock fared): one of the three buttons, or a range from Other dates
// (Yesterday, Last week, Last month or picked dates, then `custom` is {from, to}). Not remembered after leaving.
export function usePeriodChoice(params) {
  const [choice, setChoice] = useState(() => startChoiceOf(params));
  // The button an X on the range chip returns to.
  const [lastButton, setLastButton] = useState(() => (isButton(startChoiceOf(params).kind) ? startChoiceOf(params).kind : "day"));
  const isButtonPeriod = isButton(choice.kind);
  // The day the report is for is fixed when the period is chosen, so the screen does not re-read at midnight.
  const now = useMemo(() => new Date(), [choice]);
  // M2a item 1: one period object {from, to, start, end} on the local date for every figure.
  const periodObject = useMemo(() => buildMyMoneyPeriod(choice.kind, now, choice.custom), [choice, now]);
  const chooseButton = (value) => { setLastButton(value); setChoice({ kind: value }); };
  return {
    choice, isButtonPeriod, now, periodObject, chooseButton,
    // A range: the chip and the headers show its dates (1 Nov – 14 Nov), never today / this week / this month.
    rangeDates: isButtonPeriod ? "" : formatDayMonthRange(periodObject.from, periodObject.to, now),
    chooseRange: (kind, custom) => setChoice(custom ? { kind, custom } : { kind }),
    clearRange: () => chooseButton(lastButton)
  };
}

// (0) Today / This week / This month: three equal buttons, 16px, one line each at 340px. With Inter
// the labels are tracking-tight so "This month" keeps 4px or more free on each side at 340px.
// While a range shows, none is highlighted and the chip with its dates sits above them; the quiet
// Other dates row sits under them (wiring 33 CUSTOM DATE RANGE). period: what usePeriodChoice gives.
// shopRow: My money's shop dropdown, between the buttons and Other dates (rules_global.money_controls).
// inRow (My money on wide): the three controls side by side, the range chip still above the buttons.
export function PeriodChoice({ period, onOtherDates, shopRow = null, inRow = false, className = "" }) {
  const periods = (
    <>
      {!period.isButtonPeriod && <RangeChip dates={period.rangeDates} onClear={period.clearRange} />}
      <div data-periods="" className="grid grid-cols-3 gap-1 sm:gap-2" role="group" aria-label={t("money.choosePeriod")}>
        {MY_MONEY_PERIODS.map(([value, label]) => (
          <ChoiceChip kind="view" key={value} selected={period.choice.kind === value} onClick={() => period.chooseButton(value)} className={`h-11 whitespace-nowrap px-0 ${PERIOD_TEXT} sm:h-[52px]`}>{t(label)}</ChoiceChip>
        ))}
      </div>
    </>
  );
  return (
    <div data-period-choice="" className={`flex min-w-0 ${inRow ? "flex-row flex-wrap items-end gap-x-5 gap-y-2" : "flex-col gap-2"} ${className}`}>
      {/* With the 320px shop dropdown (sweep_30b point U13) the buttons are 360px, so the three stay on one row at 1024px. */}
      {inRow ? <div className={`flex min-w-0 flex-col gap-1 ${shopRow ? "w-[360px]" : "w-[420px]"}`}>{periods}</div> : periods}
      {shopRow}
      {onOtherDates && <OtherDatesRow onOpen={onOtherDates} />}
    </div>
  );
}

// onChoose(kind, custom): a quick row ("yesterday", "lastWeek", "lastMonth") or "custom" with {from, to}.
export function OtherDatesSheet({ wide = false, now = new Date(), onChoose, onClose }) {
  const [picking, setPicking] = useState(false);
  useBackHandler(true, onClose);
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
        className={`safe-bottom relative flex max-h-full w-full min-w-0 flex-col gap-3 overflow-y-auto bg-white p-5 shadow-2xl ${wide ? "max-w-[440px] rounded-[28px] border border-edge" : SHEET_EDGE}`}
      >
        {!wide && <SheetHandle />}
        <SheetHeader title={t("money.otherDatesTitle")} titleId="other-dates-title" onClose={onClose} closeLabel={t("collect.close")} />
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
            {line && <p id="range-problem" role="alert" className="text-[17px] font-name leading-snug text-status-red-900">{line}</p>}
            <PosPrimaryButton type="button" data-show-dates="" onClick={show}>{t("money.showTheseDates")}</PosPrimaryButton>
          </div>
        )}
      </section>
    </div>
  );
}
