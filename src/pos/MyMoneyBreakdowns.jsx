import { useId, useState } from "react";
import { ChartColumn, List } from "lucide-react";
import { posText as t } from "./i18n.js";
import { Amount } from "./HiddenAmount.jsx";
import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { formatDayOfMonth, formatWeekdayDayMonth, formatWeekdayShort } from "../lib/formatDate.js";
import { TEXT_ROW } from "./MyMoneyDates.jsx";

// Wiring 33 MY MONEY 2 (7 Dec 2026): the sections under the existing cards. White cards with the same
// thin border as Money in and Money spent; the Total row is the figure already on the screen.

// Soft look run 3: the 1px #E2E8F0 hairline, 1px more padding so the inside stays where it was.
const PHONE_CARD = "min-w-0 rounded-[18px] border border-[#E2E8F0] bg-white px-[15px] py-[13px]";
const WIDE_CARD = "min-w-0 rounded-[18px] border border-[#E2E8F0] bg-white p-[25px]";
const HELPER = "text-[15px] font-body leading-snug text-[#475569]";

function Heading({ children, wide, order = true }) {
  return (
    <div className="flex min-w-0 flex-col">
      <h2 className={wide ? "text-[18px] font-name leading-snug text-[#0F172A]" : "text-base font-name sm:text-lg"}>{children}</h2>
      {order && <p className={HELPER}>{t("money.biggestFirst")}</p>}
    </div>
  );
}

function rowText(wide) {
  return wide ? "text-[18px]" : "text-base sm:text-lg";
}

function TotalRow({ pesewas, hidden, wide, ...rest }) {
  return (
    <p {...rest} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 border-t-2 border-slate-300 pt-1 ${rowText(wide)}`}>
      <span className="min-w-0 font-name">{t("money.total")}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={pesewas} /></strong>
    </p>
  );
}

// SOLD EACH DAY: the chart is drawn for 2 to 31 days; one day (Today, Yesterday) and longer ranges
// only have the link Show as a list.
export const SOLD_EACH_DAY_MAX_CHART_DAYS = 31;
// Up to 7 days a column is a week day with its name under it; more days are thin columns.
const WEEK_COLUMNS = 7;

function dayAmountText(day) {
  return t("money.dayAmount", { day: formatWeekdayDayMonth(day.day), amount: formatGhs(day.pesewas) });
}

// The plain rows, one per day (day, amount): the Show as a list view, and what screen readers get.
function DayList({ days, wide, id, className = "" }) {
  return (
    <ul id={id} data-day-list="" className={`flex min-w-0 flex-col ${className}`}>
      {days.map((day) => (
        <li key={day.day} data-day-row={day.day} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 py-1 ${rowText(wide)}`}>
          <span className="min-w-0 font-body">{formatWeekdayDayMonth(day.day)}</span>
          <strong className="shrink-0 whitespace-nowrap font-amount">{formatGhs(day.pesewas)}</strong>
        </li>
      ))}
    </ul>
  );
}

// The day numbers under thin columns: 1, 15 and the last (the first, the 15th and the last day of a
// range). The first sits at the left edge and the last at the right edge, so nothing overflows.
function thinLabels(days) {
  const last = days.length - 1;
  return [0, 14, last].filter((index, position, all) => index <= last && all.indexOf(index) === position && !(index === 14 && last - 14 < 3));
}

/**
 * Wiring 33 SOLD EACH DAY: a white card with the heading Sold each day and the line Money in plus given
 * on credit; one column per day (single colour #03543F, 4px rounded top, on the baseline, scaled to the
 * biggest day; a day with no sales is a 2px grey line). The picked day (tap, or arrow keys on the focused
 * chart) is full colour and the others dim; the line under the chart reads the day and the amount. Before
 * a pick no bar is dim and the line reads Tap a bar to see a day; a second tap on the picked day (Enter
 * or Space on the chart) clears the pick. Every column is a hit area of the full chart height. Show as a list (48px) swaps in plain rows, which screen readers always get. With Hide amounts
 * on: no chart and no list, one grey line Amounts are hidden.
 */
export function SoldEachDay({ daily, hidden, wide = false, className = "" }) {
  const days = daily?.days ?? [];
  const [listShown, setListShown] = useState(false);
  const [picked, setPicked] = useState(null);
  const listId = useId();
  const drawable = days.length > 1 && days.length <= SOLD_EACH_DAY_MAX_CHART_DAYS;
  const weekColumns = days.length <= WEEK_COLUMNS;
  const biggest = days.reduce((max, day) => Math.max(max, day.pesewas), 0);
  // -1 until a day is picked.
  const selected = days.findIndex((day) => day.day === picked);
  const pick = (index) => setPicked(days[Math.min(days.length - 1, Math.max(0, index))].day);
  const tap = (index) => (index === selected ? setPicked(null) : pick(index));
  const onKeyDown = (event) => {
    if ((event.key === "Enter" || event.key === " ") && selected >= 0) {
      event.preventDefault();
      setPicked(null);
      return;
    }
    // With nothing picked, left starts at the last day and right at the first.
    const next = { ArrowLeft: selected < 0 ? days.length - 1 : selected - 1, ArrowRight: selected + 1, Home: 0, End: days.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    pick(next);
  };
  const chartShown = !hidden && drawable && !listShown;
  const labels = weekColumns ? [] : thinLabels(days);
  const listLink = listShown ? (drawable ? "money.showAsChart" : "money.hideList") : "money.showAsList";

  const ToggleIcon = listShown && drawable ? ChartColumn : List;

  return (
    // relative: the screen-reader day list (sr-only, position absolute) is placed in the card, not
    // against the page, where it made the whole document taller than the window.
    <section data-card="sold-each-day" className={`relative flex flex-col gap-2 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <div className="flex min-w-0 flex-col">
        <h2 className={wide ? "text-[18px] font-name leading-snug text-[#0F172A]" : "text-base font-name sm:text-lg"}>{t("money.soldEachDay")}</h2>
        <p className={HELPER}>{t("money.soldEachDayLine")}</p>
      </div>
      {hidden ? (
        <p data-amounts-hidden="" className={HELPER}>{t("money.amountsHidden")}</p>
      ) : (
        <>
          {chartShown && (
            <div data-chart-block="" className="flex min-w-0 flex-col gap-1">
              {/* The columns are aria-hidden; the chart is described by the list of days (below, for
                  screen readers only) and the line under it is read out when the day changes. */}
              <div
                role="group"
                tabIndex={0}
                aria-label={t("money.soldEachDayChart")}
                aria-describedby={listId}
                data-chart=""
                data-columns={weekColumns ? "week" : "thin"}
                onKeyDown={onKeyDown}
                className={`flex min-w-0 items-stretch border-b-2 border-[#CBD5E1] outline-none focus-visible:ring-4 focus-visible:ring-[#03543F]/40 ${wide ? "h-[200px]" : "h-40"}`}
              >
                {days.map((day, index) => (
                  <div
                    key={day.day}
                    aria-hidden="true"
                    data-day={day.day}
                    onClick={() => tap(index)}
                    className={`flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end ${weekColumns ? "px-1.5 sm:px-3" : "px-px"}`}
                  >
                    {day.pesewas > 0 ? (
                      // Scaled to the biggest day by flex shares of whole pesewas, as in Where the money
                      // went: the bar takes day.pesewas parts of the height and the space above the rest.
                      <>
                        <span className="block w-full" style={{ flexGrow: biggest - day.pesewas, flexBasis: 0 }} />
                        <span
                          data-bar=""
                          className={`block min-h-1 w-full rounded-t-[4px] bg-[#03543F] ${selected < 0 || index === selected ? "" : "opacity-40"}`}
                          style={{ flexGrow: day.pesewas, flexBasis: 0 }}
                        />
                      </>
                    ) : (
                      <span data-bar="" data-empty-day="" className="block h-[2px] w-full bg-[#94A3B8]" />
                    )}
                  </div>
                ))}
              </div>
              {weekColumns ? (
                <div aria-hidden="true" data-day-labels="" className="flex min-w-0">
                  {days.map((day, index) => (
                    <span key={day.day} className={`min-w-0 flex-1 text-center text-[15px] font-body ${index === selected ? "text-[#0F172A]" : "text-[#475569]"}`}>{formatWeekdayShort(day.day)}</span>
                  ))}
                </div>
              ) : (
                // One cell under each column; a number wider than its cell runs into the cells beside it
                // (to the right for the first, to the left for the last, both ways for the 15th).
                <div aria-hidden="true" data-day-labels="" className="flex min-w-0">
                  {days.map((day, index) => {
                    const labelled = labels.includes(index);
                    const align = index === 0 ? "justify-start" : index === days.length - 1 ? "justify-end" : "justify-center";
                    return (
                      <span key={day.day} className={`flex min-w-0 flex-1 ${align}`}>
                        {labelled && <span data-day-label={index} className="whitespace-nowrap text-[15px] font-body text-[#475569]">{formatDayOfMonth(day.day)}</span>}
                      </span>
                    );
                  })}
                </div>
              )}
              <p aria-live="polite" data-day-readout="" className={selected >= 0 ? `${rowText(wide)} font-amount text-[#0F172A]` : HELPER}>{selected >= 0 ? dayAmountText(days[selected]) : t("money.tapBar")}</p>
              <DayList days={days} wide={wide} id={listId} className="sr-only" />
            </div>
          )}
          {listShown && <DayList days={days} wide={wide} />}
          <button
            type="button"
            data-list-toggle=""
            aria-expanded={drawable ? undefined : listShown}
            onClick={() => setListShown((shown) => !shown)}
            className={`${TEXT_ROW} self-start`}
          >
            <ToggleIcon size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
            <span className="min-w-0">{t(listLink)}</span>
          </button>
        </>
      )}
    </section>
  );
}

// SALES BY SELLER: one compact row per seller (name, number of sales, amount sold), biggest first, then
// Another person, Name not recorded last; the Total is the Sales figure of the profit card. Hide amounts
// hides only the money.
export function SalesBySeller({ breakdown, hidden, wide = false, className = "" }) {
  return (
    <section data-card="sales-by-seller" className={`flex flex-col gap-1 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <Heading wide={wide}>{t("money.salesBySeller")}</Heading>
      <ul className="flex min-w-0 flex-col">
        {breakdown.rows.map((row) => (
          <li key={row.group ?? row.sellerId} data-seller-row={row.group ?? row.sellerId} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 py-1 ${rowText(wide)}`}>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className={`min-w-0 break-words ${row.group ? "font-body text-[#475569]" : "font-name"}`}>{row.group ? row.name : displayName(row.name)}</span>
              <span data-sales-count="" className={HELPER}>{row.count === 1 ? t("money.salesCountOne") : t("money.salesCount", { n: row.count })}</span>
            </span>
            <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
          </li>
        ))}
      </ul>
      <TotalRow data-row="sales-total" pesewas={breakdown.total} hidden={hidden} wide={wide} />
    </section>
  );
}

// WHERE THE MONEY WENT: one row per category with spending, biggest first; a thin bar (8px, #92400E)
// scaled to the biggest row, never under 2px; rows 48px or taller; the Total is Money spent. No
// percentages. With Hide amounts on: dots and no bars, and one grey line in their place.
export function WhereMoneyWent({ spending, hidden, wide = false, className = "" }) {
  const rows = spending?.rows ?? [];
  const biggest = rows.reduce((max, row) => Math.max(max, row.pesewas), 0);
  return (
    <section data-card="where-money-went" className={`flex flex-col gap-1 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <Heading wide={wide} order={rows.length > 0}>{t("money.whereMoneyWent")}</Heading>
      {rows.length === 0 ? (
        <p data-nothing-spent="" className={`${rowText(wide)} font-body text-[#475569]`}>{t("money.noMoneySpent")}</p>
      ) : (
        <>
          {hidden && <p data-amounts-hidden="" className={`${HELPER}`}>{t("money.amountsHidden")}</p>}
          <ul className="flex min-w-0 flex-col">
            {rows.map((row) => (
              <li key={row.category} data-spent-row={row.category} className="flex min-h-12 min-w-0 flex-col justify-center gap-1 py-1">
                <span className={`flex min-w-0 items-baseline justify-between gap-3 ${rowText(wide)}`}>
                  <span className="min-w-0 break-words font-body">{t(`expense.category.${row.category}`)}</span>
                  <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
                </span>
                {!hidden && (
                  // Scaled to the biggest row by flex shares of whole pesewas (no percentages): the bar
                  // takes row.pesewas parts of the line and the rest biggest − row.pesewas; never under 2px.
                  <span aria-hidden="true" data-bar="" className="flex h-2 w-full">
                    <span className="block h-2 min-w-[2px] rounded-full bg-[#92400E]" style={{ flexGrow: row.pesewas, flexBasis: 0 }} />
                    <span className="block h-2" style={{ flexGrow: biggest - row.pesewas, flexBasis: 0 }} />
                  </span>
                )}
              </li>
            ))}
          </ul>
          <TotalRow data-row="spent-total" pesewas={spending.total} hidden={hidden} wide={wide} />
        </>
      )}
    </section>
  );
}
