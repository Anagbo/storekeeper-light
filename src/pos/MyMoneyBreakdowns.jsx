import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { ColumnChart, NAMED_COLUMNS, RowListRows } from "./ColumnChart.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { shopLabel } from "./MyMoneyShops.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { formatDayOfMonth, formatWeekdayDayMonth, formatWeekdayShort } from "../lib/formatDate.js";

// Wiring 33 MY MONEY 2 (7 Dec 2026): the sections under the existing cards. White cards with the same
// thin border as Money in and Money spent; the Total row is the figure already on the screen.

// Soft look run 3: the 1px #E2E8F0 hairline, 1px more padding so the inside stays where it was.
const PHONE_CARD = "min-w-0 rounded-[18px] border border-edge bg-white px-[15px] py-[13px]";
const WIDE_CARD = "min-w-0 rounded-[18px] border border-edge bg-white p-[25px]";
const HELPER = "text-helper font-body leading-snug text-[#475569]";

// The card title: an h3 under the phone's section headings, an h2 on wide, which has none.
function Heading({ children, wide, order = true }) {
  return (
    <div className="flex min-w-0 flex-col">
      <CardTitle as={wide ? "h2" : "h3"}>{children}</CardTitle>
      {order && <p className={HELPER}>{t("money.biggestFirst")}</p>}
    </div>
  );
}

function rowText(wide) {
  return wide ? "text-[18px]" : "text-[17px] sm:text-lg";
}

function TotalRow({ pesewas, hidden, wide, text = rowText(wide), ...rest }) {
  return (
    <p {...rest} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 border-t-2 border-edge-mid pt-1 ${text}`}>
      <span className="min-w-0 font-name">{t("money.total")}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={pesewas} /></strong>
    </p>
  );
}

// The thin bar (8px) under a row, scaled to the biggest row by flex shares of whole pesewas (no percentages): the
// bar takes pesewas parts of the line and the rest biggest − pesewas; never under 2px, and no bar at all for 0.
function ThinBar({ pesewas, biggest, colour }) {
  return (
    <span aria-hidden="true" data-bar="" className="flex h-2 w-full">
      {pesewas > 0 && <span className={`block h-2 min-w-[2px] rounded-full ${colour}`} style={{ flexGrow: pesewas, flexBasis: 0 }} />}
      <span className="block h-2" style={{ flexGrow: biggest - pesewas, flexBasis: 0 }} />
    </span>
  );
}

// The day numbers under thin columns: 1, 15 and the last (the first, the 15th and the last day of a range).
function thinLabels(days) {
  const last = days.length - 1;
  return [0, 14, last].filter((index, position, all) => index <= last && all.indexOf(index) === position && !(index === 14 && last - 14 < 3));
}

/**
 * Wiring 33 SOLD EACH DAY: a white card with the heading Sold each day and the line Money in plus given
 * on credit, then the shared column chart (ColumnChart.jsx) with one column per day. With Hide amounts on:
 * no chart and no list, one grey line Amounts are hidden.
 */
export function SoldEachDay({ daily, hidden, wide = false, className = "" }) {
  const days = daily?.days ?? [];
  const label = days.length <= NAMED_COLUMNS ? formatWeekdayShort : formatDayOfMonth;
  const rows = days.map(({ day, pesewas }) => ({ key: day, label: label(day), listName: formatWeekdayDayMonth(day), value: pesewas }));
  // One day (Today, Yesterday) has no chart to draw: on wide the card shows the day's own row at once, or the line for
  // no sales, never an empty chart card (wide_v2 F). The phone keeps Show as a list.
  const oneDay = wide && !hidden && rows.length === 1;
  return (
    // relative: the screen-reader day list (sr-only, position absolute) is placed in the card, not
    // against the page, where it made the whole document taller than the window.
    <section data-card="sold-each-day" className={`relative flex flex-col gap-2 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <div className="flex min-w-0 flex-col">
        <CardTitle as={wide ? "h2" : "h3"}>{t("money.soldEachDay")}</CardTitle>
        <p className={HELPER}>{t("money.soldEachDayLine")}</p>
      </div>
      {oneDay && rows[0].value === 0 ? <p data-empty-hint="" className={`${rowText(wide)} font-body text-[#475569]`}>{t("whatSells.bestEmpty")}</p>
        : oneDay ? <RowListRows rows={rows} format={formatGhs} text={rowText(wide)} />
        : (
          <ColumnChart
            rows={rows}
            format={formatGhs}
            labelAt={thinLabels(days)}
            chartName={t("money.soldEachDayChart")}
            hint={t("money.tapBar")}
            text={rowText(wide)}
            wide={wide}
            hidden={hidden}
          />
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
      <LimitedList rows={breakdown.rows}>{(shownRows) => (
      <ul className="row-stripes flex min-w-0 flex-col">
        {shownRows.map((row) => (
          <li key={row.group ?? row.sellerId} data-seller-row={row.group ?? row.sellerId} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 py-1 ${rowText(wide)}`}>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className={`min-w-0 break-words ${row.group ? "font-body text-[#475569]" : "font-name"}`}>{row.group ? row.name : displayName(row.name)}</span>
              <span data-sales-count="" className={HELPER}>{row.count === 1 ? t("money.salesCountOne") : t("money.salesCount", { n: row.count })}</span>
            </span>
            <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
          </li>
        ))}
      </ul>
      )}</LimitedList>
      <TotalRow data-row="sales-total" pesewas={breakdown.total} hidden={hidden} wide={wide} />
    </section>
  );
}

// rules_global.all_shops_charts point 3, SALES BY SHOP (All shops only): one row per included shop with its Sales
// and a thin bar (chart-main) scaled to the biggest, biggest first; the Total is the Sales of All shops. Shops that
// are not included are not here (their rows under the hero say why). With Hide amounts on: dots and no bars.
export function SalesByShop({ breakdown, hidden, wide = false, className = "" }) {
  const text = wide ? "text-[18px]" : "text-[17px] sm:text-lg";
  const biggest = breakdown.rows.reduce((max, row) => Math.max(max, row.pesewas), 0);
  return (
    <section data-card="sales-by-shop" className={`flex flex-col gap-1 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <Heading wide={wide}>{t("money.salesByShop")}</Heading>
      {hidden && <p data-amounts-hidden="" className={HELPER}>{t("money.amountsHidden")}</p>}
      <LimitedList rows={breakdown.rows}>{(shownRows) => (
      <ul className="row-stripes flex min-w-0 flex-col">
        {shownRows.map((row) => (
          <li key={row.id} data-shop-sales-row={row.id} className="flex min-h-12 min-w-0 flex-col justify-center gap-1 py-1">
            <span className={`flex min-w-0 items-baseline justify-between gap-3 ${text}`}>
              <span className="min-w-0 break-words font-body">{shopLabel(row.name)}</span>
              <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
            </span>
            {!hidden && <ThinBar pesewas={row.pesewas} biggest={biggest} colour="bg-chart-main" />}
          </li>
        ))}
      </ul>
      )}</LimitedList>
      <TotalRow data-row="shops-total" pesewas={breakdown.total} hidden={hidden} wide={wide} text={text} />
    </section>
  );
}

// WHERE THE MONEY WENT: one row per category with spending, biggest first; a thin bar (8px, chart-spent)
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
          <LimitedList rows={rows}>{(shownRows) => (
          <ul className="row-stripes flex min-w-0 flex-col">
            {shownRows.map((row) => (
              <li key={row.category} data-spent-row={row.category} className="flex min-h-12 min-w-0 flex-col justify-center gap-1 py-1">
                <span className={`flex min-w-0 items-baseline justify-between gap-3 ${rowText(wide)}`}>
                  <span className="min-w-0 break-words font-body">{t(`expense.category.${row.category}`)}</span>
                  <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
                </span>
                {!hidden && <ThinBar pesewas={row.pesewas} biggest={biggest} colour="bg-chart-spent" />}
              </li>
            ))}
          </ul>
          )}</LimitedList>
          <TotalRow data-row="spent-total" pesewas={spending.total} hidden={hidden} wide={wide} />
        </>
      )}
    </section>
  );
}
