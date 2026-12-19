import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { loadHideAmounts } from "../db/preferences.js";
import { loadStockBatches } from "../db/stockBatches.js";
import { formatDate } from "../lib/formatDate.js";
import { getFinancialTransactions } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { bestSellersOf, slowMoversOf } from "../utils/whatSells.js";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { PosBackButton, PosCard, PosPage, PosSecondaryButton } from "./PosComponents.jsx";

// rules_global.what_sells: Best sellers of the period, and the items not sold in 30 days whatever the period is.
// Owner only, as More details. Each list reads its own records and has its own loading line, so a slow one never
// holds the other. No cost and no profit: the stock is read without its costs.

const HELPER = "text-[15px] font-body leading-snug text-[#475569]";

// What `read` gives, read once for each key while the screen is open: null while it is read, then { value }
// or { failed: true }.
function useRead(ready, key, read) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    read().then((value) => ({ key, value }), (error) => {
      console.error("Could not load what sells.", error);
      return { key, failed: true };
    }).then((next) => { if (live) setLoaded(next); });
    return () => { live = false; };
  }, [ready, key]);
  return loaded?.key === key ? loaded : null;
}

// Every item, the removed ones too. Live, so one that is removed while the screen is open leaves the lists.
// null when they cannot be read.
const loadItems = () => db.products.toArray().catch((error) => {
  console.error("Could not load the items.", error);
  return null;
});

// How many rows a list shows at first, and how many more each tap adds. Display only: the figures need every
// sale, so the whole list is worked out at once.
const PAGE_ROWS = 10;

// A heading, what there is to say when there are no rows, and the rows, a page at a time. last: a row that is
// not one of the paged ones; it ends the list once every row shows.
function ListCard({ name, heading, loaded, empty, above = null, rows = [], last = null }) {
  const [shown, setShown] = useState(PAGE_ROWS);
  const more = rows.length > shown;
  const listRef = useRef(null);
  // The last tap takes the button away, and the focus with it: it goes to the first of the rows just added.
  const focusFrom = useRef(null);
  useEffect(() => {
    if (focusFrom.current === null) return;
    listRef.current?.children?.[focusFrom.current]?.focus?.({ preventScroll: true });
    focusFrom.current = null;
  }, [shown]);
  const showMore = () => {
    if (rows.length <= shown + PAGE_ROWS) focusFrom.current = shown;
    setShown(shown + PAGE_ROWS);
  };
  return (
    <PosCard readOnly data-what-sells-list={name}>
      <h2 id={`what-sells-${name}`} className="text-[20px] font-title leading-snug text-[#0F172A]">{heading}</h2>
      {!loaded && <p role="status" className="mt-2 rounded-xl bg-slate-100 p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>}
      {loaded?.failed && <p role="alert" className="mt-2 rounded-xl border-2 border-rose-900 bg-rose-100 p-3 text-[17px] font-name text-rose-950">{t("items.loadFailed")}</p>}
      {loaded && !loaded.failed && (empty
        ? <p data-empty-hint="" className="mt-2 text-[17px] font-body">{empty}</p>
        : <>
          {above}
          <ol ref={listRef} className="mt-1 flex min-w-0 flex-col divide-y divide-[#E2E8F0]">{rows.slice(0, shown)}{!more && last}</ol>
          {more && <PosSecondaryButton type="button" data-show-more="" onClick={showMore} aria-describedby={`what-sells-${name}`} className="mx-auto mt-3 w-full max-w-[240px]">{t("whatSells.showMore")}</PosSecondaryButton>}
        </>)}
    </PosCard>
  );
}

// One row: a name, then its facts as [label, value]; a fact may be only one of the two. Phone: the facts under
// the name. Wide: one line. plain: the row that is no item, one line everywhere.
function FactRow({ id, name, plain = false, facts, wide: wideLayout }) {
  const wide = wideLayout || plain;
  return (
    <li data-what-sells-row={id} tabIndex={-1} className={`flex min-h-12 min-w-0 py-2 text-[17px] leading-snug text-[#0F172A] ${wide ? "items-center gap-6" : "flex-col justify-center gap-1"}`}>
      <span data-row-name="" className={`min-w-0 [overflow-wrap:anywhere] ${wide ? "flex-1" : ""} ${plain ? "font-body" : "font-name"}`}>{name}</span>{" "}
      <span className={`flex min-w-0 flex-wrap items-baseline gap-y-1 ${wide ? "shrink-0 justify-end gap-x-6" : "justify-between gap-x-3"}`}>
        {facts.map(([label, value], index) => (
          <span key={index} data-row-fact="" className={`whitespace-nowrap font-body ${index === facts.length - 1 ? "ml-auto" : ""}`}>
            {label}{label && value ? " " : ""}{value && <span className="font-amount tabular-nums">{value}</span>}{" "}
          </span>
        ))}
      </span>
    </li>
  );
}

function BestSellers({ loaded, list, setting, wide }) {
  const hidden = setting !== false;
  const sales = (pesewas) => <Amount pesewas={pesewas} hidden={hidden} />;
  return (
    <ListCard
      name="best"
      heading={t("whatSells.best")}
      loaded={loaded}
      empty={list && !list.rows.length && list.noItemPesewas === 0n ? t("whatSells.bestEmpty") : null}
      above={<p className={HELPER}>{t("money.biggestFirst")}{setting === true && <span data-amounts-hidden="" className="block">{t("money.amountsHidden")}</span>}</p>}
      rows={list?.rows.map(({ productId, name, unit, quantityMilli, salesPesewas }) => (
        <FactRow
          key={productId}
          id={productId}
          name={name}
          wide={wide}
          facts={[...(quantityMilli === null ? [] : [[t("deliveries.sold"), formatQuantity(quantityMilli, unit)]]), [t("deliveries.sales"), sales(salesPesewas)]]}
        />
      ))}
      last={list?.noItemPesewas > 0n && <FactRow key="no-item" id="no-item" name={t("whatSells.noItem")} plain wide={wide} facts={[[null, sales(list.noItemPesewas)]]} />}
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

export default function WhatSells({ params = {}, onBack, onUpdateParams }) {
  const { wide, wideMyMoney } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const period = usePeriodChoice(params);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const items = useLiveQuery(loadItems, [], undefined);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const hideSetting = useLiveQuery(loadHideAmounts, [], undefined);
  const { start, end } = period.periodObject;
  const sales = together(useRead(shown, `${start}-${end}`, () => getFinancialTransactions({ start, end })), items);
  const stock = together(useRead(shown, "stock", () => loadStockBatches()), items);
  const best = useMemo(() => (sales?.value ? bestSellersOf({ transactions: sales.value, products: items }) : null), [sales?.value, items]);
  const slow = useMemo(() => (stock?.value ? slowMoversOf({ batches: stock.value, products: items, now }) : null), [stock?.value, items, now]);

  // The period goes with the screen, so leaving it by the Menu or a tab and coming Back shows the same dates.
  const opened = useRef(period.choice);
  useEffect(() => {
    if (period.choice === opened.current) return;
    opened.current = period.choice;
    onUpdateParams({ moneyChoice: period.choice });
  }, [period.choice]);

  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("details.whatSells")}</h1>
      </div>
      <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} className={wide ? "w-full max-w-[420px]" : ""} />
      {sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
      {/* Keyed by the period: another period starts again at the first page. */}
      <BestSellers key={`${start}-${end}`} loaded={sales} list={best} setting={hideSetting} wide={wide} />
      <NotSold loaded={stock} list={slow} wide={wide} />
    </PosPage>
  );
}
