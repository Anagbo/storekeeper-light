import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { ColumnChart, NAMED_COLUMNS, RowStrips } from "./ColumnChart.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { shopLabel } from "./MyMoneyShops.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { StripCard, StripTable, StripTotal } from "./Strips.jsx";
import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { formatDayOfMonth, formatWeekdayDayMonth, formatWeekdayShort } from "../lib/formatDate.js";

// Wiring 33 MY MONEY 2 (7 Dec 2026): the sections under the existing cards, drawn as strips on tinted cards
// (rules_global.strips); the Total row is the figure already on the screen.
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
    <StripCard data-card="sold-each-day" className={`relative gap-2 ${className}`}>
      <div className="flex min-w-0 flex-col">
        <CardTitle as={wide ? "h2" : "h3"}>{t("money.soldEachDay")}</CardTitle>
        <p className={HELPER}>{t("money.soldEachDayLine")}</p>
      </div>
      {oneDay && rows[0].value === 0 ? <p data-empty-hint="" className={`${rowText(wide)} font-body text-[#475569]`}>{t("whatSells.bestEmpty")}</p>
        : oneDay ? <RowStrips rows={rows} format={formatGhs} />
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
    </StripCard>
  );
}

// SALES BY SELLER: one compact row per seller under the headings Seller, Sales, Amount (rules_global.column_headings
// point 8), biggest first, then Another person, Name not recorded last; the Total is the Sales figure of the profit
// card. Hide amounts hides only the money.
export function SalesBySeller({ breakdown, hidden, wide = false, className = "" }) {
  return (
    <StripCard data-card="sales-by-seller" className={className}>
      <Heading wide={wide}>{t("money.salesBySeller")}</Heading>
      <LimitedList rows={breakdown.rows} rowSelector="[data-seller-row]">{(shownRows) => (
        <StripTable
          columns={[{ id: "seller", head: t("details.seller") }, { id: "sales", head: t("deliveries.sales") }, { id: "amount", head: t("expense.amount") }]}
          rows={shownRows.map((row) => ({
            key: row.group ?? row.sellerId,
            "data-seller-row": row.group ?? row.sellerId,
            plain: Boolean(row.group),
            cells: {
              seller: <span className={row.group ? "text-[#475569]" : undefined}>{row.group ? row.name : displayName(row.name)}</span>,
              sales: row.count,
              amount: <Amount hidden={hidden} pesewas={row.pesewas} />
            }
          }))}
        />
      )}</LimitedList>
      <StripTotal data-row="sales-total" label={t("money.total")}><Amount hidden={hidden} pesewas={breakdown.total} /></StripTotal>
    </StripCard>
  );
}

// rules_global.all_shops_charts point 3, SALES BY SHOP (All shops only): one row per included shop with its Sales
// and a thin bar (chart-main) scaled to the biggest, biggest first; the Total is the Sales of All shops. Shops that
// are not included are not here (their rows under the hero say why). With Hide amounts on: dots and no bars.
export function SalesByShop({ breakdown, hidden, wide = false, className = "" }) {
  const biggest = breakdown.rows.reduce((max, row) => Math.max(max, row.pesewas), 0);
  return (
    <StripCard data-card="sales-by-shop" className={className}>
      <Heading wide={wide}>{t("money.salesByShop")}</Heading>
      {hidden && <p data-amounts-hidden="" className={HELPER}>{t("money.amountsHidden")}</p>}
      <LimitedList rows={breakdown.rows} rowSelector="[data-shop-sales-row]">{(shownRows) => (
        <StripTable
          columns={[{ id: "shop" }, { id: "amount" }]}
          rows={shownRows.map((row) => ({
            key: row.id,
            "data-shop-sales-row": row.id,
            plain: true,
            cells: { shop: shopLabel(row.name), amount: <Amount hidden={hidden} pesewas={row.pesewas} /> },
            bar: hidden ? null : { value: row.pesewas, biggest, colour: "bg-chart-main" }
          }))}
        />
      )}</LimitedList>
      <StripTotal data-row="shops-total" label={t("money.total")}><Amount hidden={hidden} pesewas={breakdown.total} /></StripTotal>
    </StripCard>
  );
}

// WHERE THE MONEY WENT: one row per category with spending, biggest first; a thin bar (8px, chart-spent)
// scaled to the biggest row, never under 2px; rows 48px or taller; the Total is Money spent. No
// percentages. With Hide amounts on: dots and no bars, and one grey line in their place.
export function WhereMoneyWent({ spending, hidden, wide = false, className = "" }) {
  const rows = spending?.rows ?? [];
  const biggest = rows.reduce((max, row) => Math.max(max, row.pesewas), 0);
  return (
    <StripCard data-card="where-money-went" className={className}>
      <Heading wide={wide} order={rows.length > 0}>{t("money.whereMoneyWent")}</Heading>
      {rows.length === 0 ? (
        <p data-nothing-spent="" className={`${rowText(wide)} font-body text-[#475569]`}>{t("money.noMoneySpent")}</p>
      ) : (
        <>
          {hidden && <p data-amounts-hidden="" className={`${HELPER}`}>{t("money.amountsHidden")}</p>}
          <LimitedList rows={rows} rowSelector="[data-spent-row]">{(shownRows) => (
            <StripTable
              columns={[{ id: "category" }, { id: "amount" }]}
              rows={shownRows.map((row) => ({
                key: row.category,
                "data-spent-row": row.category,
                plain: true,
                cells: { category: t(`expense.category.${row.category}`), amount: <Amount hidden={hidden} pesewas={row.pesewas} /> },
                bar: hidden ? null : { value: row.pesewas, biggest, colour: "bg-chart-spent" }
              }))}
            />
          )}</LimitedList>
          <StripTotal data-row="spent-total" label={t("money.total")}><Amount hidden={hidden} pesewas={spending.total} /></StripTotal>
        </>
      )}
    </StripCard>
  );
}
