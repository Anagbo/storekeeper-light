import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowDown, ArrowUp, CreditCard } from "lucide-react";
import { db } from "../db/db.js";
import { aliasesOf } from "../db/accountAliases.js";
import { getMeta } from "../db/meta.js";
import { currentActorId } from "../db/envelope.js";
import { getShopState } from "../db/shopState.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import {
  formatGhs,
  getFinancialTransactions,
  isSaleRecord,
  splitCountableTransactions,
  summarizeFinancialTransactions
} from "../lib/money.js";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { useTodayRange } from "./useTodayRange.js";
import { ChoiceChip, PosPage } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { isOwner, useCan } from "../sync/role.js";
import { askSellerFirst, chosenSeller } from "../sync/sellingAs.js";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";
import { createPosTransactionRows, describeTransactionRow, filterPosTransactionRows, hasMoreThanOneSeller, recordsOfPerson, withoutMoneySpent, withSellerNames, withSellerTags } from "./transactionFeed.js";
import { rememberedSaleSellers } from "../db/saleSellers.js";
import { refreshStaffNamesIfDue, rememberedStaffNames } from "./staffNames.js";
import { useOnline } from "./useOnline.js";
import { Chip, hasSoldByTag, SoldByTag, sumWideRows, TransactionTable, WhatText } from "./TransactionTable.jsx";
import { HiddenAmount } from "./HiddenAmount.jsx";
import { PHONE_LAYOUT } from "./layout.js";
import { SECONDARY_FILL, SOFT_TILE } from "./softTile.js";

// Summary tiles (rules_global.soft_tiles, 24 Nov 2026, phone and wide): Money in, Spent and Given on
// credit are soft tiles (#F1F5F9, no border, no coloured edge, dark text). Each label has a small neutral
// 22px icon: arrow up for Money in, arrow down for Spent, card for Given on credit.
const SUMMARY_ICONS = { "money-in": ArrowUp, spent: ArrowDown, "given-on-credit": CreditCard };
function SummaryLabel({ kind }) {
  const Icon = SUMMARY_ICONS[kind];
  const key = { "money-in": "transactions.moneyIn", spent: "transactions.spent", "given-on-credit": "transactions.givenOnCredit" }[kind];
  return (
    <CardTitle as="p" tight tone="text-[#334155]" className="flex items-center gap-1.5">
      <Icon data-summary-icon="" size={22} strokeWidth={2.2} className="shrink-0 text-[#334155] max-[389px]:hidden" aria-hidden="true" />
      <span className="min-w-0">{t(key)}</span>
    </CardTitle>
  );
}

// money_rules.corrected (6 Dec 2026): a "Corrected" row under Given on credit, only when a debt was lowered
// today. Not money and not subtracted from Given on credit; it lowers the profit (33).
// It is a profit adjustment, so it shows only with view_profit (a salesperson still sees each
// "Balance corrected" row, not this total line).
function CorrectedLine({ pesewas, className }) {
  const seesProfit = useCan("view_profit");
  if (!seesProfit || !(pesewas > 0)) return null;
  return (
    <p data-summary-corrected="" className={`flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 font-body text-[#334155] ${className}`}>
      <span className="min-w-0">{t("transactions.corrected")}</span>
      <span className="whitespace-nowrap font-amount">{formatGhs(pesewas)}</span>
    </p>
  );
}

const FILTERS = ["all", "sold", "spent", "credit", "mine"];
// Money spent is view_today_spent (the owner's): a salesperson has no Spent tile, filter or column.
const filtersFor = (seesSpent) => (seesSpent ? FILTERS : FILTERS.filter((value) => value !== "spent"));
// The Spent and Given on credit amounts: 22px bold, smaller only when the tile is too narrow for it.
const TILE_AMOUNT = "whitespace-nowrap text-[length:max(17px,min(22px,14.3cqi))] font-amount leading-tight";

// Amount colours (wiring 24): money in green with +, spent amber-brown with −, credit-only dark red
// with no sign (nothing was received).
const AMOUNT_TONES = {
  in: { className: "text-status-money-in", sign: "+" },
  spent: { className: "text-[#0F172A]", sign: "−" },
  credit: { className: "text-[#0F172A]", sign: "" },
  neutral: { className: "text-slate-800", sign: "" },
  undone: { className: "", sign: "" }
};

// One row: title and amount on line 1, chips and time on line 2.
// TAPPABLE ROWS (layout_v2 point 11, V2-4; it replaces wiring 24 "Rows are not buttons" on the phone): a cash sale, a
// merchant-confirmed MoMo sale or a Cash + MoMo split (row.viewable) is ONE button, the whole row (56px or more), with
// the tappable look of a row (white, the 1px #CBD5E1 hairline of the secondary look, no chevron), that opens 30 in
// view mode. Every other row (credit sales, part payments, payments, money spent, debts, corrections) looks as today
// and is not a button: no chevron, no hover, not focusable. Wide (the table) has no tappable rows.
// An undone cash sale (rules_global.undo_cash_sale point 7) is the same button with every word muted (#475569), the
// Undone chip and its amount with no sign; it still opens Details.
// hidden (Home's Latest card, rules_global.home_layout point 5, with Hide amounts on): every amount of the row (the
// amount, an amount in the title or a chip) is the masked form, and no accessible name carries a number.
export function TransactionRow({ row, onOpen, hidden = false }) {
  const view = describeTransactionRow(row);
  const tone = AMOUNT_TONES[view.tone] ?? AMOUNT_TONES.neutral;
  const label = view.ariaLabel && !hidden ? `${view.ariaLabel}. ${formatTime(row.timestamp)}` : undefined;
  const masked = hidden ? <HiddenAmount /> : null;
  const lines = (
    <>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <b data-row-title="" className="min-w-0 text-lg font-name leading-tight [overflow-wrap:anywhere]">{hidden ? <WhatText text={view.title} masked={masked} /> : view.title}</b>
        <b data-row-amount="" className={`shrink-0 whitespace-nowrap text-[22px] font-amount leading-tight ${tone.className}`}>{hidden ? <>{tone.sign}{masked}</> : `${tone.sign}${formatGhs(view.amountPesewas)}`}</b>
      </div>
      <div className="flex min-w-0 items-end justify-between gap-2">
        <span className="flex min-w-0 flex-wrap gap-1.5">
          {view.chips.map((chip) => <Chip key={`${chip.kind}:${chip.label}`} chip={chip} masked={masked} />)}
          {hasSoldByTag(row) && <SoldByTag name={row.soldByName} />}
        </span>
        <time className="shrink-0 whitespace-nowrap text-[17px] font-body text-slate-800" dateTime={new Date(row.timestamp).toISOString()}>
          {formatTime(row.timestamp)}
        </time>
      </div>
    </>
  );
  if (row.viewable && onOpen) {
    return (
      <div role="listitem" data-row-tone={view.tone} className="min-w-0">
        <button
          type="button"
          data-row-open=""
          aria-label={label}
          onClick={() => onOpen(row.id)}
          className={`flex min-h-14 w-full min-w-0 flex-col gap-1.5 rounded-[18px] ${SECONDARY_FILL} px-[15px] py-[11px] text-left ${row.undone ? "text-[#475569]" : "text-[#0F172A]"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}
        >
          {lines}
        </button>
      </div>
    );
  }
  return (
    <article role="listitem" aria-label={label} data-row-tone={view.tone} className="flex min-w-0 flex-col gap-1.5 rounded-[18px] border border-edge bg-white px-[15px] py-[11px]">
      {lines}
    </article>
  );
}

// ---- Wide layout (wiring 24, D4): three cards, the filters, then one table. Wide only; the phone is unchanged. ----

const WIDE_CARD = `flex min-w-0 flex-col justify-center ${SOFT_TILE} px-4 py-4 text-[#0F172A]`;
// 40px bold at most; smaller only when the card is too narrow for GH₵12,345.00 (never clipped).
const WIDE_AMOUNT = "block whitespace-nowrap text-[length:max(28px,min(40px,12.5cqi))] font-amount-big leading-tight";

function WideSummary({ totals, rail, seesSpent }) {
  return (
    <section aria-label={t("transactions.summary")} className={`grid min-w-0 gap-4 ${rail ? "grid-cols-2" : seesSpent ? "grid-cols-[1.5fr_1fr_1fr]" : "grid-cols-[1.5fr_1fr]"}`}>
      <div data-summary="money-in" className={`amount-fit-container ${WIDE_CARD} ${rail && seesSpent ? "col-span-2" : ""}`}>
        <SummaryLabel kind="money-in" />
        <p data-wide-amount="" className="block whitespace-nowrap text-[length:max(28px,min(56px,12.5cqi))] font-amount-big leading-none">{formatGhs(totals.cashInflow)}</p>
      </div>
      {seesSpent && <div data-summary="spent" className={`amount-fit-container ${WIDE_CARD}`}>
        <SummaryLabel kind="spent" />
        <p data-wide-amount="" className={WIDE_AMOUNT}>{formatGhs(totals.expenses)}</p>
      </div>}
      <div data-summary="given-on-credit" className={`amount-fit-container ${WIDE_CARD}`}>
        <SummaryLabel kind="given-on-credit" />
        <p data-credit-amount="" data-wide-amount="" className={WIDE_AMOUNT}>{formatGhs(totals.creditGiven)}</p>
        <CorrectedLine pesewas={totals.corrected} className="text-[17px]" />
      </div>
    </section>
  );
}

// The records as the screen shows them: rows and the tiles' totals.
function viewOf(records, supplierNames) {
  const { countable, skipped } = splitCountableTransactions(records);
  const sales = skipped.filter(isSaleRecord).length;
  return {
    transactions: createPosTransactionRows(countable, supplierNames),
    totals: summarizeFinancialTransactions(countable),
    uncounted: { sales, other: skipped.length - sales }
  };
}

function UncountedTransactions({ uncounted }) {
  const { sales = 0, other = 0 } = uncounted ?? {};
  if (!sales && !other) return null;
  return (
    <div className="text-[17px] text-slate-700">
      {sales > 0 && <p>{sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: sales })}</p>}
      {other > 0 && <p>{other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: other })}</p>}
    </div>
  );
}

function WideTransactions({ seesSpent, data, filter, setFilter, visibleRows, date, layout, onRetry }) {
  const rail = layout.mode === "rail";
  return (
    <PosPage wide rail={rail} className="flex flex-col gap-5 tabular-nums">
      <div className="flex min-w-0 flex-col gap-1">
        <ScreenHeader wide title={t("transactions.title")} />
        <p data-today-date="" className="text-center text-[17px] font-body text-slate-800">{t("transactions.todayDate", { date })}</p>
      </div>
      {data.status === "loading" ? (
        <section role="status" aria-label={t("transactions.loading")} className="h-40 animate-pulse rounded-[18px] bg-slate-200" />
      ) : data.status === "error" ? (
        <section role="alert" className="flex flex-col items-center gap-3 rounded-2xl border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
          <p className="text-[17px] font-name text-status-red-950">{t("transactions.loadFailed")}</p>
          <button type="button" onClick={onRetry} className="min-h-12 rounded-xl border-2 border-status-red-900 bg-white px-4 font-button text-status-red-900">{t("transactions.retry")}</button>
        </section>
      ) : (
        <>
          <WideSummary totals={data.totals} rail={rail} seesSpent={seesSpent} />
          <UncountedTransactions uncounted={data.uncounted} />
          <div role="group" aria-label={t("transactions.filters")} className={rail ? `grid ${seesSpent ? "grid-cols-5" : "grid-cols-4"} gap-3` : "flex flex-wrap gap-3"}>
            {filtersFor(seesSpent).map((value) => (
              <ChoiceChip
                kind="view"
                key={value}
                selected={filter === value}
                onClick={() => setFilter(value)}
                className={`h-[52px] ${rail ? "w-full min-w-0" : "w-40"} whitespace-nowrap text-[17px] font-button`}
              >
                {t(`transactions.filter.${value}`)}
              </ChoiceChip>
            ))}
          </div>
          {visibleRows.length ? (
            <LimitedList rows={visibleRows} resetKey={filter} rowSelector="tbody tr">{(shownRows) => <TransactionTable showSpent={seesSpent} rows={shownRows} totals={sumWideRows(data.transactions)} layout={layout} />}</LimitedList>
          ) : (
            <p data-empty="" className="py-2 text-[17px] font-body text-slate-700">{t("transactions.empty")}</p>
          )}
        </>
      )}
    </PosPage>
  );
}

// onOpenSale(id): a tappable row (phone only) opens 30 in view mode; restoreScroll: the page's scroll when 24 was
// left for it, given back on return (Back from 30 shows 24 where it was). fromTab: opened by its own tab
// (bottom_bar_today), which exists only without view_reports; then there is no Back button.
export default function TodaysTransactions({ onBack, layout = PHONE_LAYOUT, onOpenSale, restoreScroll, restoreShown, fromTab = false }) {
  const seesSpent = useCan("view_today_spent");
  const seesReports = useCan("view_reports");
  const tabDestination = fromTab && !seesReports;
  const [picked, setFilter] = useState("all");
  const [reloadKey, setReloadKey] = useState(0);
  const range = useTodayRange();
  // NAMES WITHOUT OPENING MY MONEY (wiring 24, 12 Dec 2026): on the owner’s phone, online, the kept staff
  // list is refreshed (at most once every 5 minutes, src/pos/staffNames.js), then the rows read it again.
  const online = useOnline();
  const owner = isOwner();
  useEffect(() => {
    let live = true;
    refreshStaffNamesIfDue({ owner, online }).then((asked) => { if (asked && live) setReloadKey((key) => key + 1); }, () => {});
    return () => { live = false; };
  }, [owner, online]);
  const loaded = useLiveQuery(async () => {
    try {
      const [records, suppliers, actorId, staffNames, saleSellers, meta] = await Promise.all([
        getFinancialTransactions(range), db.suppliers.toArray(), currentActorId(db),
        rememberedStaffNames(db).catch(() => new Map()), rememberedSaleSellers(db).catch(() => new Set()), getMeta(db)
      ]);
      // A salesperson re-added after a server reset: their earlier ids are still them.
      const aliases = { userId: actorId, previous: await aliasesOf(getShopState().shopId, actorId) };
      const allowed = seesSpent ? records : withoutMoneySpent(records);
      const supplierNames = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]));
      // SELLER TAG ON EVERY PHONE (wiring 24, 12 Dec 2026): who else sells here, from the kept staff list
      // and the remembered sellers of this phone's sales (src/db/saleSellers.js), never the whole history.
      // On the owner's phone the local owner (sales made before sign-up, given the user id when sent) is
      // the owner too.
      const owner = isOwner();
      const myIds = [actorId, ...aliases.previous, ...(owner ? [meta?.localOwnerActorId] : [])];
      const sellerTags = {
        myIds,
        names: staffNames,
        owner,
        multiple: hasMoreThanOneSeller({ myIds, staffIds: [...staffNames.keys()], saleSellerIds: [...saleSellers] })
      };
      return { status: "ready", records: allowed, supplierNames, actorId, aliases, sellerTags, ...viewOf(allowed, supplierNames) };
    } catch (error) {
      console.error("Could not load today’s transactions.", error);
      return { status: "error", transactions: [], totals: null };
    }
  }, [range.start, range.end, reloadKey, seesSpent], { status: "loading", transactions: [], totals: null });
  // Mine (wiring 24): the person selling is the chosen seller on a shared phone, else the signed-in
  // person. On a shared phone with nobody chosen the chip asks 87 first, and All shows until then.
  const sellerList = useSellerList();
  useSellingAs();
  const seller = sellerList.shared ? chosenSeller() : null;
  const filter = picked === "mine" && sellerList.shared && !seller ? "all" : picked;
  const pick = (value) => {
    if (value === "mine" && askSellerFirst(() => setFilter(value))) return;
    setFilter(value);
  };
  const mine = filter === "mine" && loaded.status === "ready";
  const personId = sellerList.shared ? seller?.userId : loaded.actorId;
  const personAliases = loaded.aliases && personId && loaded.aliases.userId === personId ? loaded.aliases.previous : [];
  const data = mine
    ? { status: "ready", ...viewOf(recordsOfPerson(loaded.records, personId, sellerList.shared, personAliases), loaded.supplierNames) }
    : loaded;
  const filtered = data.status !== "ready" ? [] : mine ? data.transactions : filterPosTransactionRows(data.transactions, filter);
  const visibleRows = sellerList.shared
    ? withSellerNames(filtered, sellerList.sellers, loaded.aliases)
    : withSellerTags(filtered, loaded.sellerTags);
  // Back from 30 in view mode: the page scrolls to where it was once the rows are drawn again (one time).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !(restoreScroll > 0) || data.status !== "ready" || typeof globalThis.requestAnimationFrame !== "function") return undefined;
    const frame = globalThis.requestAnimationFrame(() => {
      restored.current = true;
      const area = globalThis.document?.querySelector?.("[data-page-area]");
      if (area) area.scrollTop = restoreScroll;
    });
    return () => globalThis.cancelAnimationFrame?.(frame);
  }, [data.status, restoreScroll]);

  if (layout.wide) {
    return <WideTransactions seesSpent={seesSpent} data={data} filter={filter} setFilter={pick}visibleRows={visibleRows} date={formatDate(range.start)} layout={layout} onRetry={() => setReloadKey((key) => key + 1)} />;
  }

  return (
    <PosPage className="flex flex-col gap-3 px-4 sm:px-6 lg:gap-5">
      <div className="flex min-w-0 flex-col gap-1">
        <ScreenHeader title={t("transactions.title")} onBack={tabDestination ? undefined : onBack} />
        <p data-today-date="" className="text-center text-[17px] font-body text-slate-600">{t("transactions.todayDate", { date: formatDate(range.start) })}</p>
      </div>

      {data.status === "loading" ? (
        <section role="status" aria-label={t("transactions.loading")} className="flex flex-col gap-3">
          <div className="h-20 animate-pulse rounded-[20px] bg-slate-200" />
          <div className="grid grid-cols-2 gap-2">
            {[1, 2].map((card) => <div key={card} className="h-16 animate-pulse rounded-[18px] bg-slate-200" />)}
          </div>
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {[1, 2, 3, 4].map((filterButton) => <div key={filterButton} className="h-[52px] animate-pulse rounded-[14px] bg-slate-200" />)}
          </div>
          <div className="flex flex-col gap-2">
            {[1, 2, 3].map((row) => <div key={row} className="h-[76px] animate-pulse rounded-[18px] bg-slate-200" />)}
          </div>
        </section>
      ) : data.status === "error" ? (
        <section role="alert" className="flex flex-col items-center gap-3 rounded-2xl border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
          <p className="font-name text-status-red-950">{t("transactions.loadFailed")}</p>
          <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="min-h-11 rounded-xl border-2 border-status-red-900 bg-white px-4 font-button text-status-red-900">
            {t("transactions.retry")}
          </button>
        </section>
      ) : (
        <>
          <section aria-label={t("transactions.summary")} className="flex flex-col gap-2 lg:gap-4">
            <div data-summary="money-in" className={`min-w-0 ${SOFT_TILE} px-4 py-3 text-[#0F172A]`}>
              <SummaryLabel kind="money-in" />
              <p className="whitespace-nowrap text-[34px] font-amount-big leading-tight">{formatGhs(data.totals.cashInflow)}</p>
            </div>
            <div className={seesSpent ? "grid grid-cols-2 gap-2" : "grid"}>
              {/* Soft tiles (24 Nov 2026): no border, no coloured edge, dark numbers (Given on credit is not
                  red). The amount follows the tile width (22px at most), so a five-digit cedi amount is never
                  clipped at 340px. */}
              {seesSpent && <div data-summary="spent" className={`amount-fit-container min-w-0 ${SOFT_TILE} px-1.5 py-2 sm:px-3 text-[#0F172A]`}>
                <SummaryLabel kind="spent" />
                <p className={TILE_AMOUNT}>{formatGhs(data.totals.expenses)}</p>
              </div>}
              <div data-summary="given-on-credit" className={`amount-fit-container min-w-0 ${SOFT_TILE} px-1.5 py-2 sm:px-3 text-[#0F172A]`}>
                <SummaryLabel kind="given-on-credit" />
                <p data-credit-amount="" className={TILE_AMOUNT}>{formatGhs(data.totals.creditGiven)}</p>
                <CorrectedLine pesewas={data.totals.corrected} className="text-[17px]" />
              </div>
            </div>
          </section>

          <UncountedTransactions uncounted={data.uncounted} />

          {/* Five chips (four for a salesperson): each as wide as its word, sharing the rest of the row. */}
          <div role="group" aria-label={t("transactions.filters")} className="flex gap-1 sm:gap-2">
            {filtersFor(seesSpent).map((value) => (
              <ChoiceChip
                kind="view"
                key={value}
                selected={filter === value}
                onClick={() => pick(value)}
                className={`h-[52px] flex-auto text-[17px]`}
              >
                {t(`transactions.filter.${value}`)}
              </ChoiceChip>
            ))}
          </div>

          {visibleRows.length ? (
            <div role="list" aria-label={t(`transactions.filter.${filter}`)} className="flex flex-col gap-2">
              <LimitedList rows={visibleRows} resetKey={filter} start={restoreShown} rowSelector="[role=listitem]">{(shownRows, shown) => (
              shownRows.map((row) => <TransactionRow key={row.id} row={row} onOpen={onOpenSale && ((saleId) => onOpenSale(saleId, shown))} />)
              )}</LimitedList>
            </div>
          ) : (
            <p data-empty="" className="py-2 text-center text-[17px] font-body text-slate-700">{t("transactions.empty")}</p>
          )}
        </>
      )}
    </PosPage>
  );
}
