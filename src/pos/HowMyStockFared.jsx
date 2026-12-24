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
import { SECONDARY_FILL } from "./softTile.js";
import { useStockBatches } from "./useStockBatches.js";

// rules_global.analysis_screens point 3 and stock_leftovers point 1: the Stock screen of More details: Money on your
// shelf (only for a person who may see costs), Running out soon, then How my stock fared. Owner only, as More
// details. The period chooses the deliveries by the day they arrived; their figures are as of now, so another
// period reads nothing again. Beside the title (below 1024px: beside How my stock fared), the stock of now as a file
// (ExportButtons), read and made only when it is asked for.

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// The deliveries of every item that is not removed, newest first: { item, unit, unitChanged, batch }.
// names: Map(itemId -> name) of those items.
function deliveriesOf(items, names) {
  const rows = [];
  for (const [itemId, { batches, unit, unitChanged }] of items) {
    if (!names.has(itemId)) continue;
    for (const batch of batches) {
      if (batch.source === "delivery") rows.push({ itemId, name: names.get(itemId), unit, unitChanged, batch });
    }
  }
  // Goods that came on one day: the last recorded first, then the item's name and the id, so the order never moves.
  return rows.sort((left, right) =>
    right.batch.arrivedAt - left.batch.arrivedAt || right.batch.recordedAt - left.batch.recordedAt ||
    compare(left.name, right.name) || compare(left.batch.id, right.batch.id));
}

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
    <button type="button" data-stock-row={batch.id} onClick={onOpen} className={`flex w-full min-w-0 flex-col gap-1 rounded-2xl ${SECONDARY_FILL} p-4 text-left text-[17px] font-body leading-snug text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>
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
    </button>
  );
}

// The deliveries of the period (rules_global.list_limit). start: how many were showing when a row was opened, for Back.
// columns: the deliveries in two columns, newest first from left to right.
function DeliveryList({ rows, start, seesCost, hidden, wide, columns, onOpen }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <LimitedList rows={rows} start={start} rowSelector="[data-stock-row]" describedBy="stock-fared-heading">{(shownRows, shown) => {
        const cards = shownRows.map((row) => <DeliveryRow key={row.batch.id} row={row} seesCost={seesCost} hidden={hidden} wide={wide} onOpen={() => onOpen(row.itemId, shown)} />);
        return columns ? <div className="grid min-w-0 grid-cols-2 gap-4">{cards}</div> : cards;
      }}</LimitedList>
    </div>
  );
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
  const rows = deliveries?.filter(({ batch }) => batch.arrivedAt >= start && batch.arrivedAt < end);
  const failed = shown && loaded?.failed === true;

  // A new period starts at the first 10 again.
  const periodKey = `${start}-${end}`;

  // The period and the page go with the screen, so Back from the item shows the same deliveries.
  function open(itemId, shownRows) {
    onUpdateParams({ moneyChoice: period.choice, stockPage: { periodKey, shownRows } });
    onNavigate("ItemDeliveries", { itemId });
  }
  const exportButtons = shown ? <ExportButtons screen="stock" wide={wideMyMoney} /> : null;

  return (
    <PosPage wide={wide} rail={mode === "rail"} className={`flex flex-col ${wide ? "gap-4" : "gap-3"}`}>
      <ScreenHeader title={t("details.stock")} onBack={onBack} wide={wide} right={wideMyMoney ? exportButtons : null} rightWidth={EXPORT_WIDTH_PX} />
      {/* Wide (wide_v2 F): the two cards beside each other; a card that is alone has the whole width. */}
      {items && names && (
        <div data-stock-cards="" className={`grid min-w-0 ${wide ? "gap-4" : "gap-3"} ${wideMyMoney ? "grid-cols-2 [&>*:only-child]:col-span-2" : "grid-cols-1"}`}>
          {loaded.seesCost && <MoneyOnShelf items={items} names={names} setting={setting} wide={wide} />}
          <RunningOutSoon items={items} names={names} wide={wide} />
        </div>
      )}
      {/* rules_global.phone_download: below 1024px the download button is on this row, not under the title of the page. */}
      <div data-heading-row="" className="flex min-w-0 items-center justify-between gap-3">
        <SectionHeading id="stock-fared-heading" className="min-w-0">{t("stockFared.heading")}</SectionHeading>
        {!wideMyMoney && exportButtons}
      </div>
      <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} inRow={wide} />
      {sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
      <p data-deliveries-note="" className="text-helper font-body text-[#475569]">{t("deliveries.oldestFirst")}</p>
      {failed && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("items.loadFailed")}</p>}
      {!rows && !failed && <p role="status" className="rounded-xl bg-light-press p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>}
      {rows?.length === 0 && <p data-empty-hint="" className="text-[17px] font-body">{t("stockFared.empty")}</p>}
      {rows?.length > 0 && <DeliveryList key={periodKey} rows={rows} start={params.stockPage?.periodKey === periodKey ? params.stockPage.shownRows : undefined}
        seesCost={loaded.seesCost} hidden={hidden} wide={wide} columns={wideMyMoney} onOpen={open} />}
    </PosPage>
  );
}
