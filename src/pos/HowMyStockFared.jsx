import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { loadHideAmounts } from "../db/preferences.js";
import { LimitedList } from "./LimitedList.jsx";
import { formatDate } from "../lib/formatDate.js";
import { formatQuantity } from "../lib/quantity.js";
import { EXPORT_WIDTH_PX, ExportButtons } from "./ExportButtons.jsx";
import { posText as t } from "./i18n.js";
import { profitLine, quantityLines, salesLine } from "./ItemDeliveries.jsx";
import { useLayoutContext } from "./layout.js";
import MoneyOnShelf from "./MoneyOnShelf.jsx";
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { PosPage } from "./PosComponents.jsx";
import RunningOutSoon from "./RunningOutSoon.jsx";
import { ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { StripCard, StripTable } from "./Strips.jsx";
import { SECONDARY_FILL } from "./softTile.js";
import { useStockBatches } from "./useStockBatches.js";
import { arrivedIn, deliveriesOf } from "../utils/deliveries.js";

// rules_global.analysis_screens point 3 and stock_page_order point 1: the Stock screen of More details: How my stock
// fared, then Money on your shelf (only for a person who may see costs), then Running out soon. Owner only, as More
// details. The period chooses the deliveries by the day they arrived; their figures are as of now, so another
// period reads nothing again. Beside the title the stock as a file (ExportButtons), read and made only when it is
// asked for.

// The lines of a row: [label, value]. No cost or no right to see it: no Profit at all, never 0.
function rowLines({ batch, unit }, seesCost, hidden) {
  return [
    ...quantityLines(batch, unit),
    salesLine(batch, hidden),
    ...(seesCost && batch.profitPesewas !== null ? [profitLine(batch, hidden)] : []),
    ...(batch.soldOutBy === "sale" ? [[t("deliveries.daysToSellOut"), String(batch.daysToSellOut)]] : [])
  ];
}

// One delivery; the whole row opens its item's Deliveries. An item whose unit changed after it was sold has no
// figures here either (rules_global.batch_engine point 7), only the reason.
function DeliveryRow({ row, seesCost, hidden, wide, onOpen }) {
  const { batch, name, unit, unitChanged } = row;
  return (
    <button type="button" data-stock-row={batch.id} onClick={onOpen} className={`flex w-full min-w-0 rounded-2xl ${SECONDARY_FILL} p-4 text-left text-[17px] font-body leading-snug text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>
      {/* The lines are in a box of their own, never laid out by the button (older browsers, TransactionRow.jsx). */}
      <span className="flex w-full min-w-0 flex-col gap-1">
        <span className="flex w-full min-w-0 items-center justify-between gap-2">
          <span data-stock-row-name="" className="min-w-0 flex-1 text-[18px] font-name [overflow-wrap:anywhere]">{name}</span>
          <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
        </span>
        <span className="flex w-full min-w-0 flex-wrap items-baseline justify-between gap-x-3">
          <span data-stock-row-date="">{t("deliveries.arrived")} {formatDate(batch.arrivedAt)}</span>
          {!unitChanged && <span data-stock-row-quantity="" className="ml-auto whitespace-nowrap font-amount tabular-nums">{formatQuantity(batch.quantityMilli, unit)}</span>}
        </span>
        {unitChanged ? <span data-stock-row-reason="" className="text-[#475569]">{t("deliveries.unitChanged")}</span> : (
          <span className={`mt-1 grid w-full min-w-0 gap-x-8 gap-y-1 ${wide ? "grid-cols-2" : "grid-cols-1"}`}>
            {rowLines(row, seesCost, hidden).map(([label, value]) => (
              <span key={label} data-stock-row-line={label} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <span>{label}</span>{" "}
                <span className="ml-auto whitespace-nowrap font-amount tabular-nums">{value}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </button>
  );
}

// rules_global.column_headings point 7, from 1024px: one row for each delivery, with the figures of its card
// (rowLines) under their own words. Lost and Profit are there only when a delivery of the period has one (rows: all of
// them, so Show more never changes the columns).
function DeliveryTable({ rows, shownRows, seesCost, hidden, onOpen }) {
  const lost = rows.some(({ batch, unitChanged }) => !unitChanged && batch.lostMilli > 0);
  const profit = seesCost && rows.some(({ batch, unitChanged }) => !unitChanged && batch.profitPesewas !== null);
  const columns = [{ id: "item", head: t("items.nameFallback") }, { id: "arrived", head: t("deliveries.arrived"), words: true }, { id: "quantity", head: t("deliveries.quantity") }, { id: "sold", head: t("deliveries.sold") }, ...(lost ? [{ id: "lost", head: t("deliveries.lost") }] : []), { id: "left", head: t("deliveries.left") }, { id: "sales", head: t("deliveries.sales") }, ...(profit ? [{ id: "profit", head: t("deliveries.profit") }] : [])];
  return (
    <StripTable
      columns={columns}
      rows={shownRows.map((row) => {
        const { batch, name, unit, unitChanged, itemId } = row;
        const figures = new Map(unitChanged ? [] : rowLines(row, seesCost, hidden));
        const date = `stock-row-date-${batch.id}`;
        return {
          key: batch.id,
          // The figures are found by the words of the card.
          cells: {
            ...Object.fromEntries(columns.slice(3).map(({ id, head }) => [id, figures.get(head) ?? null])),
            item: name,
            arrived: <span id={date}>{formatDate(batch.arrivedAt)}</span>,
            quantity: formatQuantity(batch.quantityMilli, unit)
          },
          reason: unitChanged ? t("deliveries.unitChanged") : null,
          open: { "data-stock-row": batch.id, "aria-describedby": date, onClick: () => onOpen(itemId) }
        };
      })}
    />
  );
}

// The deliveries of the period (rules_global.list_limit). start: how many were showing when a row was opened, for Back.
// table: from 1024px, one table in place of the cards.
function DeliveryList({ rows, start, seesCost, hidden, wide, table, onOpen }) {
  const list = (
    <LimitedList rows={rows} start={start} rowSelector="[data-stock-row]" describedBy="stock-fared-heading">{(shownRows, shown) => (table
      ? <DeliveryTable rows={rows} shownRows={shownRows} seesCost={seesCost} hidden={hidden} onOpen={(itemId) => onOpen(itemId, shown)} />
      : shownRows.map((row) => <DeliveryRow key={row.batch.id} row={row} seesCost={seesCost} hidden={hidden} wide={wide} onOpen={() => onOpen(row.itemId, shown)} />)
    )}</LimitedList>
  );
  return table ? <StripCard data-stock-table="">{list}</StripCard> : <div className="flex min-w-0 flex-col gap-3">{list}</div>;
}

// Items that are not removed. Live, so one that is removed while the screen is open leaves the list.
const loadItemNames = async () => (await db.products.toArray()).filter((item) => !isDeleted(item)).map(({ id, name }) => [id, name]);

export default function HowMyStockFared({ params = {}, onBack, onNavigate, onUpdateParams }) {
  const { wide, wideMyMoney, mode } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const period = usePeriodChoice(params);
  const [sheetOpen, setSheetOpen] = useState(false);
  const loaded = useStockBatches(null, shown);
  const itemNames = useLiveQuery(loadItemNames, [], undefined);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const setting = useLiveQuery(loadHideAmounts, [], undefined);
  const hidden = setting !== false;
  const items = shown && loaded && !loaded.failed ? loaded.items : null;
  const names = useMemo(() => itemNames && new Map(itemNames), [itemNames]);
  const deliveries = useMemo(() => (items && names ? deliveriesOf(items, names) : null), [items, names]);
  const { start, end } = period.periodObject;
  const rows = deliveries && arrivedIn(deliveries, period.periodObject);
  const failed = shown && loaded?.failed === true;

  // A new period starts at the first 10 again.
  const periodKey = `${start}-${end}`;

  // The period and the page go with the screen, so Back from the item shows the same deliveries.
  function open(itemId, shownRows) {
    onUpdateParams({ moneyChoice: period.choice, stockPage: { periodKey, shownRows } });
    onNavigate("ItemDeliveries", { itemId });
  }
  const exportButtons = shown ? <ExportButtons screen="stock" period={period.periodObject} wide={wideMyMoney} /> : null;

  return (
    <PosPage wide={wide} rail={mode === "rail"} className={`flex flex-col ${wide ? "gap-4" : "gap-3"}`}>
      <ScreenHeader title={t("details.stock")} onBack={onBack} wide={wide} right={exportButtons} rightWidth={wideMyMoney ? EXPORT_WIDTH_PX : undefined} />
      <SectionHeading id="stock-fared-heading">{t("stockFared.heading")}</SectionHeading>
      <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} inRow={wide} />
      {sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
      <p data-deliveries-note="" className="text-helper font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
      {failed && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("items.loadFailed")}</p>}
      {!rows && !failed && <p role="status" className="rounded-xl bg-light-press p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>}
      {rows?.length === 0 && <p data-empty-hint="" className="text-[17px] font-body">{t("stockFared.empty")}</p>}
      {rows?.length > 0 && <DeliveryList key={periodKey} rows={rows} start={params.stockPage?.periodKey === periodKey ? params.stockPage.shownRows : undefined}
        seesCost={loaded.seesCost} hidden={hidden} wide={wide} table={wideMyMoney} onOpen={open} />}
      {/* Under the section (stock_page_order point 1). Wide (wide_v2 F): the two cards beside each other; a card that is
          alone has the whole width. */}
      {items && names && (
        <div data-stock-cards="" className={`grid min-w-0 ${wide ? "gap-4" : "gap-3"} ${wideMyMoney ? "grid-cols-2 [&>*:only-child]:col-span-2" : "grid-cols-1"}`}>
          {loaded.seesCost && <MoneyOnShelf items={items} names={names} setting={setting} />}
          <RunningOutSoon items={items} names={names} />
        </div>
      )}
    </PosPage>
  );
}
