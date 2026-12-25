import { useId, useState } from "react";
import { ChartColumn, List } from "lucide-react";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { TEXT_ROW } from "./MyMoneyDates.jsx";
import { StripTable } from "./Strips.jsx";

// rules_global.busiest_times point 5: the one column chart of the app, with its readout, its list form and the
// button between the two. Sold each day (33) draws its days with it, Busiest days and hours its counts.

// The chart is drawn for 2 to 31 rows; one row and longer ranges only have the link Show as a list.
const MAX_COLUMNS = 31;
// Up to 7 rows a column has its label under it; more rows are thin columns.
export const NAMED_COLUMNS = 7;

// The rows, one per column (name, value), as the strips of rules_global.strips: the Show as a list view. rules_global.list_limit:
// the list a person reads is limited; the chart's description for screen readers is whole.
export function RowStrips({ rows, format }) {
  return (
    <LimitedList rows={rows} rowSelector="[data-day-row]">{(shownRows) => (
      <StripTable
        columns={[{ id: "name" }, { id: "value" }]}
        rows={shownRows.map((row) => ({ key: row.key, "data-day-row": row.key, plain: true, cells: { name: row.listName, value: format(row.value) } }))}
      />
    )}</LimitedList>
  );
}

// The same rows for screen readers only, while the chart shows.
function SpokenRows({ rows, format, id }) {
  return (
    <ul id={id} data-day-list="" className="sr-only">
      {rows.map((row) => <li key={row.key} data-day-row={row.key}><span>{row.listName}</span> <strong>{format(row.value)}</strong></li>)}
    </ul>
  );
}

/**
 * rows: [{ key, label, listName, value }]: the label stands under the column, the list name in the list and in
 * the readout; value is a whole number from 0, and format makes its text. labelAt: which rows have their label
 * under thin columns (the first sits at the left edge and the last at the right edge, so nothing overflows).
 * chartName: what screen readers call the chart; hint: the line before a pick. text and small: the text sizes of
 * the rows and of the labels. toggleOf: the id of the heading that tells two list buttons on one card apart.
 * Put it in a card with position relative: the screen-reader list is placed in the card, not against the page.
 *
 * One column per row (single colour chart-main, 4px rounded top, on the baseline, scaled to the biggest; a zero is
 * a 2px grey line). The picked one (tap, or arrow keys on the focused chart) is full colour and the others dim;
 * the line under the chart reads its name and value. Before a pick no bar is dim and the line is the hint; a
 * second tap on the picked one (Enter or Space on the chart) clears the pick. Every column is a hit area of the
 * full chart height. Show as a list (48px) swaps in plain rows, which screen readers always get. hidden: no
 * chart and no list, one grey line Amounts are hidden.
 */
export function ColumnChart({ rows, format, labelAt = [], chartName, hint, text, small = "text-[15px]", wide = false, hidden = false, toggleOf }) {
  const [listShown, setListShown] = useState(false);
  const [picked, setPicked] = useState(null);
  const listId = useId();
  // The grey lines under the chart are helper lines (text-helper); the axis labels keep `small`.
  const helper = "text-helper font-body leading-snug text-[#475569]";
  const drawable = rows.length > 1 && rows.length <= MAX_COLUMNS;
  const named = rows.length <= NAMED_COLUMNS;
  const biggest = rows.reduce((max, row) => Math.max(max, row.value), 0);
  // -1 until a column is picked.
  const selected = rows.findIndex((row) => row.key === picked);
  const pick = (index) => setPicked(rows[Math.min(rows.length - 1, Math.max(0, index))].key);
  const tap = (index) => (index === selected ? setPicked(null) : pick(index));
  const onKeyDown = (event) => {
    if ((event.key === "Enter" || event.key === " ") && selected >= 0) {
      event.preventDefault();
      setPicked(null);
      return;
    }
    // With nothing picked, left starts at the last column and right at the first.
    const next = { ArrowLeft: selected < 0 ? rows.length - 1 : selected - 1, ArrowRight: selected + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    pick(next);
  };
  if (hidden) return <p data-amounts-hidden="" className={helper}>{t("money.amountsHidden")}</p>;

  const listLink = listShown ? (drawable ? "money.showAsChart" : "money.hideList") : "money.showAsList";
  const ToggleIcon = listShown && drawable ? ChartColumn : List;
  return (
    <>
      {drawable && !listShown && (
        <div data-chart-block="" className="flex min-w-0 flex-col gap-1">
          {/* The columns are aria-hidden; the chart is described by the list of rows (below, for
              screen readers only) and the line under it is read out when the pick changes. */}
          <div
            role="group"
            tabIndex={0}
            aria-label={chartName}
            aria-describedby={listId}
            data-chart=""
            data-columns={named ? "week" : "thin"}
            onKeyDown={onKeyDown}
            className={`flex min-w-0 items-stretch border-b-2 border-edge-strong outline-none focus-visible:ring-4 focus-visible:ring-primary-alt/40 ${wide ? "h-[200px]" : "h-40"}`}
          >
            {rows.map((row, index) => (
              <div
                key={row.key}
                aria-hidden="true"
                data-day={row.key}
                onClick={() => tap(index)}
                className={`flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end ${named ? "px-1.5 sm:px-3" : "px-px"}`}
              >
                {row.value > 0 ? (
                  // Scaled to the biggest by flex shares of whole numbers, as in Where the money went: the
                  // bar takes row.value parts of the height and the space above the rest.
                  <>
                    <span className="block w-full" style={{ flexGrow: biggest - row.value, flexBasis: 0 }} />
                    <span
                      data-bar=""
                      className={`block min-h-1 w-full rounded-t-[4px] bg-chart-main ${selected < 0 || index === selected ? "" : "opacity-40"}`}
                      style={{ flexGrow: row.value, flexBasis: 0 }}
                    />
                  </>
                ) : (
                  <span data-bar="" data-empty-day="" className="block h-[2px] w-full bg-chart-empty" />
                )}
              </div>
            ))}
          </div>
          {named ? (
            <div aria-hidden="true" data-day-labels="" className="flex min-w-0">
              {rows.map((row, index) => (
                <span key={row.key} className={`min-w-0 flex-1 text-center ${small} font-body ${index === selected ? "text-[#0F172A]" : "text-[#475569]"}`}>{row.label}</span>
              ))}
            </div>
          ) : (
            // One cell under each column; a label wider than its cell runs into the cells beside it (to the
            // right for the first, to the left for the last, both ways for one in between).
            <div aria-hidden="true" data-day-labels="" className="flex min-w-0">
              {rows.map((row, index) => {
                const align = index === 0 ? "justify-start" : index === rows.length - 1 ? "justify-end" : "justify-center";
                return (
                  <span key={row.key} className={`flex min-w-0 flex-1 ${align}`}>
                    {labelAt.includes(index) && <span data-day-label={index} className={`whitespace-nowrap ${small} font-body text-[#475569]`}>{row.label}</span>}
                  </span>
                );
              })}
            </div>
          )}
          <p aria-live="polite" data-day-readout="" className={selected >= 0 ? `${text} font-amount text-[#0F172A]` : helper}>{selected >= 0 ? t("money.dayAmount", { day: rows[selected].listName, amount: format(rows[selected].value) }) : hint}</p>
          <SpokenRows rows={rows} format={format} id={listId} />
        </div>
      )}
      {listShown && <RowStrips rows={rows} format={format} />}
      <button
        type="button"
        data-list-toggle=""
        aria-expanded={drawable ? undefined : listShown}
        aria-describedby={toggleOf}
        onClick={() => setListShown((shown) => !shown)}
        className={`${TEXT_ROW} self-start`}
      >
        <ToggleIcon size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
        <span className="min-w-0">{t(listLink)}</span>
      </button>
    </>
  );
}
