import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { loadHideAmounts } from "../db/preferences.js";
import { loadStockBatches } from "../db/stockBatches.js";
import { formatDate } from "../lib/formatDate.js";
import { getFinancialTransactions } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { bestSellersOf, slowMoversOf } from "../utils/whatSells.js";
import { BusiestTimes } from "./BusiestTimes.jsx";
import { loadBusiestTimes } from "./busiestTimes.js";
import { ColumnRow, FactRow, ListCard, useRead } from "./DetailsList.jsx";
import { EXPORT_WIDTH_PX, ExportButtons } from "./ExportButtons.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { periodBefore } from "./periodBefore.js";
import { PosPage } from "./PosComponents.jsx";
import { salesMoneyOf } from "./salesMoney.js";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { AgainstBefore, HowSalesWerePaid } from "./WhatSellsMoney.jsx";

// rules_global.what_sells: Best sellers of the period, and the items not sold in 30 days whatever the period is;
// above them the two money cards of the period (rules_global.analysis_5_6), last the busiest days and hours of the
// last 8 whole weeks, whatever the period is (rules_global.busiest_times). Owner only, as More details. Each
// part has its own loading line and waits only for the records it needs, so a slow one never holds another: the
// sales of the period are read once for three of them. No cost and no profit: the stock is read without its costs.
// Beside the title the Daily summary and the sales of the same period as a file (ExportButtons), read
// and made only when it is asked for.

const HELPER = "text-helper font-body leading-snug text-[#475569]";

// Every item, the removed ones too. Live, so one that is removed while the screen is open leaves the lists.
// null when they cannot be read.
const loadItems = () => db.products.toArray().catch((error) => {
  console.error("Could not load the items.", error);
  return null;
});

function BestSellers({ loaded, list, setting }) {
  const hidden = setting !== false;
  const sales = (pesewas) => <Amount pesewas={pesewas} hidden={hidden} />;
  return (
    <ListCard
      name="best"
      heading={t("whatSells.best")}
      loaded={loaded}
      empty={list && !list.rows.length && list.noItemPesewas === 0n ? t("whatSells.bestEmpty") : null}
      above={<p className={HELPER}>{t("money.biggestFirst")}{setting === true && <span data-amounts-hidden="" className="block">{t("money.amountsHidden")}</span>}</p>}
      heads={[t("items.nameFallback"), t("deliveries.sold"), t("deliveries.sales")]}
      longest={list?.noItemPesewas > (list?.rows[0]?.salesPesewas ?? 0) ? list.noItemPesewas : list?.rows[0]?.salesPesewas}
      rows={list?.rows.map(({ productId, name, unit, quantityMilli, salesPesewas }) => (
        <ColumnRow key={productId} data-what-sells-row={productId} name={name} values={[quantityMilli === null ? null : formatQuantity(quantityMilli, unit), sales(salesPesewas)]} />
      ))}
      last={list?.noItemPesewas > 0n && <ColumnRow key="no-item" data-what-sells-row="no-item" name={t("whatSells.noItem")} plain values={[null, sales(list.noItemPesewas)]} />}
    />
  );
}

function NotSold({ loaded, list, wide }) {
  return (
    <ListCard
      name="slow"
      heading={t("whatSells.slow")}
      loaded={loaded}
      empty={list && !list.rows.length ? t(list.countsStock ? "whatSells.slowEmpty" : "whatSells.slowNoStock") : null}
      rows={list?.rows.map(({ productId, name, unit, onHandMilli, lastSaleAt }) => (
        <FactRow
          key={productId}
          id={productId}
          name={name}
          wide={wide}
          facts={[
            [t("stock.left", { quantity: formatQuantity(onHandMilli, unit) }), null],
            lastSaleAt === null ? [t("whatSells.neverSold"), null] : [t("whatSells.lastSold"), formatDate(lastSaleAt)]
          ]}
        />
      ))}
    />
  );
}

// A list is ready when its own records and the items are here.
const together = (read, items) => (read?.failed || items === null ? { failed: true } : read && items ? read : null);

// The money figures of one period's records. Figures that cannot be worked out never take the screen down.
function moneyOf(read) {
  if (!read || read.failed) return read;
  try {
    return { value: salesMoneyOf(read.value) };
  } catch (error) {
    console.error("Could not work out the money figures.", error);
    return { failed: true };
  }
}
// Both sides of the comparison, with the days that name them.
function againstOf(shown, read) {
  if (shown?.failed || read?.failed) return { failed: true };
  if (!shown || !read) return null;
  const before = moneyOf({ value: read.value.records });
  return before.failed ? before : { value: { days: read.value.days, shown: shown.value, before: before.value } };
}

export default function WhatSells({ params = {}, onBack, onUpdateParams }) {
  const { wide, wideMyMoney, mode } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const period = usePeriodChoice(params);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const items = useLiveQuery(loadItems, [], undefined);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const hideSetting = useLiveQuery(loadHideAmounts, [], undefined);
  const { kind, start, end } = period.periodObject;
  const records = useRead(shown, `${start}-${end}`, () => getFinancialTransactions({ start, end }));
  const sales = together(records, items);
  // The period before stops at the moment it is read, which is when the sales above are read.
  const recordsBefore = useRead(shown, `${kind}-${start}-${end}`, async () => {
    const days = periodBefore(period.periodObject);
    return { days, records: await getFinancialTransactions(days.before) };
  });
  const money = useMemo(() => moneyOf(records), [records]);
  const against = useMemo(() => againstOf(money, recordsBefore), [money, recordsBefore]);
  const stock = together(useRead(shown, "stock", () => loadStockBatches()), items);
  // Asked for last: the parts above it on the screen come first.
  const busiest = useRead(shown, "busiest", () => loadBusiestTimes(db, now));
  const best = useMemo(() => (sales?.value ? bestSellersOf({ transactions: sales.value, products: items }) : null), [sales?.value, items]);
  const slow = useMemo(() => (stock?.value ? slowMoversOf({ batches: stock.value, products: items, now }) : null), [stock?.value, items, now]);

  // The period goes with the screen, so leaving it by the Menu or a tab and coming Back shows the same dates.
  const opened = useRef(period.choice);
  useEffect(() => {
    if (period.choice === opened.current) return;
    opened.current = period.choice;
    onUpdateParams({ moneyChoice: period.choice });
  }, [period.choice]);

  const exportButtons = shown ? <ExportButtons screen="whatSells" period={period.periodObject} wide={wideMyMoney} /> : null;
  return (
    // Wide (wide_v2 F): the money cards and the two lists in two columns, the charts across the full width.
    <PosPage wide={wide} rail={mode === "rail"} className={`flex flex-col ${wide ? "gap-4" : "gap-3"}`}>
      <ScreenHeader title={t("details.whatSells")} onBack={onBack} wide={wide} right={exportButtons} rightWidth={wideMyMoney ? EXPORT_WIDTH_PX : undefined} />
      <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} inRow={wide} />
      {sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
      <div data-money-cards="" className={`grid min-w-0 ${wide ? "gap-4" : "gap-3"} ${wideMyMoney ? "grid-cols-2" : "grid-cols-1"}`}>
        <AgainstBefore loaded={against} now={period.now} setting={hideSetting} />
        <HowSalesWerePaid loaded={money} setting={hideSetting} />
        {/* Keyed by the period: another period starts again at the first page. */}
        <BestSellers key={`${start}-${end}`} loaded={sales} list={best} setting={hideSetting} />
        {/* Half the page has no room for a name, what is left and a date on one line. */}
        <NotSold loaded={stock} list={slow} wide={wide && !wideMyMoney} />
      </div>
      <BusiestTimes loaded={busiest} wide={wide} sideBySide={wideMyMoney} />
    </PosPage>
  );
}
