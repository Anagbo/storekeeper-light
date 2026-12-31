import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTodayRange } from "./useTodayRange.js";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight, CirclePlus, ShoppingCart } from "lucide-react";
import { homeTransactionsPlacement } from "../config/homeTransactions.js";
import { db } from "../db/db.js";
import { loadHideAmounts, saveHideAmounts } from "../db/preferences.js";
import { latestReminderAt, loadReminderEvents } from "../db/reminders.js";
import { formatTime, formatWeekdayDate } from "../lib/formatDate.js";
import {
  getFinancialTransactions,
  getOutstandingDebtPesewas,
  isSaleRecord,
  summarizePosMoneySafely
} from "../lib/money.js";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { buildWhatsAppReminderText } from "../utils/whatsapp.js";
import { posText as t } from "./startTexts.js";
import { HOME_TWO_COLUMN_MIN_PX, PHONE_LAYOUT } from "./layout.js";
import {
  getUrgentCustomerDebts,
  summarizeOwedPeople,
} from "./money.js";
import { Amount, HiddenAmount, HideAmountsButton } from "./HiddenAmount.jsx";
import { hasSavedPhone, PersonRow } from "./PartyCard.jsx";
import { PosCard, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { useReminderCheck } from "./ReminderCheck.jsx";
import ConnectNotice, { useConnectNotice } from "./ConnectNotice.jsx";
import StockNotice, { stockAttention } from "./StockNotice.jsx";
import { isDeleted } from "../db/envelope.js";
import { phoneHeroSize, SOFT_HERO, SOFT_HERO_EYE, SOFT_HERO_LABEL, WIDE_HERO } from "./softTile.js";
import { useCan } from "../sync/role.js";
import { createPosTransactionRows, withoutMoneySpent } from "./transactionFeed.js";
import { compactLine, describeWideRow, TransactionTable, WhatText } from "./TransactionTable.jsx";
import { TransactionRow } from "./TransactionRow.jsx";
import { TimedLoading } from "./TimedLoading.jsx";

// The quiet "not counted" line counts only the skipped records that fall in the period Home shows
// (today); a reversal from another day that the totals query also reads is not counted here.
// A skipped entry names the record by id; its date is read from the record itself.
export function countUncountedInPeriod(skipped = [], range, transactions = []) {
  const byId = new Map(transactions.map((record) => [record.id, record]));
  const inPeriod = skipped.map((entry) => byId.get(entry?.id) ?? entry).filter((record) => {
    const when = record?.createdAt;
    return typeof when === "number" && when >= range.start && when < range.end;
  });
  return { sales: inPeriod.filter((record) => isSaleRecord(record)).length, other: inPeriod.filter((record) => !isSaleRecord(record)).length };
}

// Collect first: the phone shows the first person, wide Home (D1) up to two
// (wide_layout.approved_additions 3): the same list in the same order (getUrgentCustomerDebts).
export const COLLECT_FIRST_PHONE = 1;
export const COLLECT_FIRST_WIDE = 2;
// The small table on wide Home: the latest rows of 24, See all opens the rest.
export const HOME_TABLE_ROWS = 5;
// The narrow card fits what the height allows, so it is given every row of today (Today’s transactions shows 24).
const HOME_TABLE_LOADED_ROWS = 24;
// The phone's Latest card (rules_global.home_layout point 5): the last three of today.
export const HOME_LATEST_ROWS = 3;

// Wide Home's small table (D1) and the phone's Latest card: read-only, from the same rows as Today's transactions
// (24). A row that cannot be read must not stop Home loading: the card then says so and See all still opens 24.
async function loadHomeTable(transactions, limit = HOME_TABLE_LOADED_ROWS) {
  try {
    const suppliers = await db.suppliers.toArray();
    const rows = createPosTransactionRows(transactions, new Map(suppliers.map((supplier) => [supplier.id, supplier.name])));
    // An undone cash sale shows on 24 only (rules_global.undo_cash_sale point 7).
    return rows.filter((row) => !row.undone).slice(0, limit);
  } catch (error) {
    console.error("Could not show today’s transactions on Home.", error);
    return null;
  }
}

// Stock that cannot be read must not stop Home loading: the card is then not shown.
async function loadStockAttention() {
  try {
    return stockAttention((await db.products.toArray()).filter((product) => !isDeleted(product)));
  } catch (error) {
    console.error("Could not check the stock for Home.", error);
    return null;
  }
}

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";

// ---- the pieces, shared by the phone and the wide layouts (same labels, same accessible names) ----------

// Home hero B (wiring 22, rules_global.soft_tiles, 24 Nov 2026): a soft grey tile with dark text, white
// Money in and Spent chips and a white eye button; Sell is the only saturated block on Home.
// A salesperson sees Money in only: money left would tell what was spent.
// Cash left today (and its Money spent tile) is view_today_spent; Money in today and the Money in tile
// are view_today. Neither: no block.
// footer (phone, rules_global.home_layout point 5 ROW): the last row of the card, under a thin line.
function MoneyLeftBlock({ data, hidden, onToggleHidden, wide, seesSpent, seesToday, footer = null }) {
  if (!seesSpent && !seesToday) return null;
  const label = t(seesSpent ? "home.cashLeftToday" : "home.moneyInToday");
  const heroPesewas = seesSpent ? data.totals.cashLeft : data.totals.moneyIn;
  return (
    <section data-block={seesSpent ? "money-left" : "money-in"} aria-label={label} className={`amount-fit-container min-w-0 ${wide ? WIDE_HERO : `${SOFT_HERO} amount-fit-hero p-[18px]`}`}>
      <div className="-my-1.5 flex items-center justify-between gap-2">
        <p className={`min-w-0 text-lg font-name ${SOFT_HERO_LABEL}`}>{label}</p>
        <HideAmountsButton hidden={hidden} onToggle={onToggleHidden} className={SOFT_HERO_EYE} />
      </div>
      <p className={wide ? "mt-0.5 block whitespace-nowrap text-[56px] font-amount-big leading-none tracking-tight" : "amount-fit mt-1.5 font-amount-big tracking-tight"} style={wide || hidden ? undefined : { fontSize: phoneHeroSize(heroPesewas) }}><Amount hidden={hidden} pesewas={heroPesewas} /></p>
      {seesSpent && <div className={`flex ${wide ? "mt-auto gap-4 pt-3" : "mt-2.5 gap-2"}`}>
        {seesToday && <div className={`amount-fit-container min-w-0 flex-1 rounded-[14px] ${wide ? "bg-light-tile px-4 py-2" : "bg-white px-3 py-2"}`}>
          <p className={`font-name text-[17px]${wide ? " leading-tight" : ""}`}>{t("home.moneyIn")}</p>
          <p className={wide ? "block whitespace-nowrap text-[28px] font-amount-big leading-tight" : "amount-fit font-amount"}><Amount hidden={hidden} pesewas={data.totals.moneyIn} /></p>
        </div>}
        <div className={`amount-fit-container min-w-0 flex-1 rounded-[14px] ${wide ? "bg-light-tile px-4 py-2" : "bg-white px-3 py-2"}`}>
          <p className={`font-name text-[17px]${wide ? " leading-tight" : ""}`}>{t("home.moneySpent")}</p>
          <p className={wide ? "block whitespace-nowrap text-[28px] font-amount-big leading-tight" : "amount-fit font-amount"}><Amount hidden={hidden} pesewas={data.totals.moneySpent} /></p>
        </div>
      </div>}
      {/* Returns (2.5.0): what came back today, the same number as on My money and in the Daily summary. */}
      {seesSpent && data.totals.returned > 0 && (
        <p data-home-returned="" className={`flex min-w-0 flex-wrap items-baseline gap-x-2 text-[17px] ${SOFT_HERO_LABEL} ${wide ? "mt-2" : "mt-2.5"}`}>
          <span className="font-name">{t("money.returned")}</span>
          <span className="whitespace-nowrap font-amount text-[#0F172A]"><Amount hidden={hidden} pesewas={data.totals.returned} /></span>
        </p>
      )}
      {footer && <div data-home-today-footer="" className="-mx-[18px] -mb-[18px] mt-3 border-t border-edge px-[18px]">{footer}</div>}
    </section>
  );
}

// rules_global.home_layout point 5 ROW: Today’s transactions as one row with a chevron, the whole row the target
// (52px or taller), opening the same list as the old button did.
function TransactionsRow({ onNavigate }) {
  return (
    <button type="button" data-home-transactions-row="" onClick={() => onNavigate("TodaysTransactions")} className={`flex min-h-[52px] w-full min-w-0 items-center justify-between gap-2 rounded-lg text-left text-[18px] font-button text-[#0F172A] ${FOCUS} focus-visible:outline-primary-ring`}>
      <span className="min-w-0">{t("home.transactionsLink")}</span>
      <ChevronRight size={22} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

function SellButton({ onNavigate, className = "", wide = false }) {
  return (
    <button type="button" data-home-sell="" onClick={() => onNavigate("Sell")} className={`flex w-full items-center justify-center gap-3 ${wide ? "rounded-2xl text-[28px] font-button" : "rounded-[20px] text-[30px] font-button"} bg-primary px-4 text-on-primary ${FOCUS} focus-visible:outline-primary-ring ${className}`}>
      <ShoppingCart size={28} aria-hidden="true" /> {t("app.sell")}
    </button>
  );
}

function SpentButton({ onNavigate, className = "", wide = false, icon = true }) {
  return (
    <PosSecondaryButton type="button" data-home-spent="" onClick={() => onNavigate("SpentMoney")} className={`flex w-full items-center justify-center ${wide ? "gap-3" : "gap-2"} ${className}`}>
      {icon && <CirclePlus size={wide ? 24 : 22} aria-hidden="true" />} {t("home.spentMoneyAction")}
    </PosSecondaryButton>
  );
}

// rules_global.home_layout point 2: Sell (the stronger one, a little wider) and Money spent side by side, both 56px.
// Without record_expenses Sell has the row alone. Below 400px (layout.js narrow) Money spent drops its plus icon so
// its label stays on one line beside Sell; the label and the accessible name are unchanged.
// Without sell too (the owner who may only look) there is no row.
function PhoneActions({ onNavigate, sells, recordsSpent, narrow }) {
  if (!sells && !recordsSpent) return null;
  return (
    <div data-home-actions="" className={sells && recordsSpent ? "grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] gap-3" : "flex"}>
      {sells && <SellButton onNavigate={onNavigate} className="h-14 text-[28px]!" />}
      {recordsSpent && <SpentButton onNavigate={onNavigate} icon={!narrow} className="h-14 whitespace-nowrap px-3" />}
    </div>
  );
}

function Uncounted({ data }) {
  const sales = data.uncounted?.sales ?? 0;
  const other = data.uncounted?.other ?? 0;
  if (sales <= 0 && other <= 0) return null;
  return (
    <div data-uncounted="">
      {sales > 0 && <p className="text-helper text-slate-700">{sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: sales })}</p>}
      {other > 0 && <p className="text-helper text-slate-700">{other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: other })}</p>}
    </div>
  );
}

// 22 Owed card (redesign 11 Nov 2026): white, 2px light grey border; no coloured left edge (24 Nov 2026).
// See all has a 48px minimum touch target.
// "Nobody owes" (14 Nov 2026): the caller renders it only when someone has a balance above zero.
// Each Collect first person is the shared PersonRow (rules_global.person_row): the whole top row opens
// the person; Collect, WhatsApp and Call keep their own targets; WhatsApp goes through openWhatsApp.
function OwedCard({ data, hidden, urgent, onNavigate, onWhatsApp, wide }) {
  const owedPeople = data.owed?.people ?? 0;
  const owedLate = data.owed?.late ?? 0;
  const owedCountLine = [
    owedPeople === 1 ? t("home.peopleOne") : t("home.peopleMany", { n: owedPeople }),
    owedLate > 0 ? t("home.lateCount", { n: owedLate }) : ""
  ].filter(Boolean).join(" · ");
  return (
    <section data-owed-card="" aria-label={t("home.owedToYou")} className={`flex min-w-0 flex-col gap-2.5 rounded-[18px] border border-edge bg-white ${wide ? "px-[21px] py-[17px]" : "px-[17px] py-[15px]"}`}>
      <button type="button" onClick={() => onNavigate("PeopleWhoOweYou")} aria-label={t("home.owedSeeAllAria")} className="flex w-full min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1 text-left text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring">
        <span className="min-w-0">
          <CardTitle as="span" tight className="block leading-normal!">{t("home.owedToYou")}</CardTitle>
          <b data-owed-total="" className={`block whitespace-nowrap leading-tight text-[#0F172A] ${wide ? "text-[40px] font-amount-big" : "text-[30px] font-amount-big"}`}><Amount hidden={hidden} pesewas={data.debtPesewas} /></b>
          {owedPeople > 0 && <span data-owed-count="" className="mt-0.5 block text-helper text-slate-600">{owedCountLine}</span>}
        </span>
        {/* On the line of the card's title (sweep_30b point 38): 48px high, the title's line is 26px, so 11px up. */}
        <span data-owed-see-all="" className={`-mt-[11px] inline-flex min-h-12 shrink-0 items-center whitespace-nowrap text-[17px] text-primary font-button`}>{t("home.seeAll")}</span>
      </button>
      <div className="h-px bg-edge-soft" />
      <CardTitle tight className="leading-normal!">{t("home.collectFirst")}</CardTitle>
      {urgent.map((entry, index) => (
        <Fragment key={entry.debt.debtId}>
          {index > 0 && <div aria-hidden="true" className="h-px bg-edge-soft" />}
          <PersonRow
            data-urgent-debtor=""
            wide={wide}
            collectOutlined={wide}
            maskedAmount={hidden ? <HiddenAmount /> : null}
            name={entry.debt.customerName}
            amountPesewas={entry.debt.amountPesewas}
            dueDate={entry.debt.dueDate}
            phone={entry.debt.phone}
            onOpen={() => onNavigate("DebtorDetail", entry.debt)}
            onCollect={() => onNavigate("CollectPayment", entry.debt)}
            onWhatsApp={onWhatsApp(entry)}
            onAddContact={() => onNavigate("DebtorDetail", { debtId: entry.debt.debtId, customerName: entry.debt.customerName, editContact: true })}
          />
        </Fragment>
      ))}
    </section>
  );
}

// Wide Home (wiring 22 Home row 3): Today's transactions as a small table (Time, What, Money in, Owed,
// Spent) with See all, full width below the Owed card. Every row shows its amount. The
// header button is the phone's "Today's transactions" control: same accessible name, same destination.
// rail: 12px side padding instead of 20px (with the page's 20px), so five-digit amounts in every column
// fit at 768px (decided 21 Nov 2026).
const MORE_LINE_PX = 48;

// The narrow card's body (wide_layout, Home two columns): the card is as tall as the Owed card and never
// taller (the wrapper sets the height, the card is absolutely positioned in it). Only the rows that fit
// completely are shown, newest first; a "+N more · See all" line says how many are left. Heights come from
// an invisible copy of all the rows, re-read when the body size or the rows change.
function FittedCompactRows({ rows, hidden, onNavigate }) {
  const [bodyNode, setBodyNode] = useState(null);
  const measureRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [fit, setFit] = useState(null);
  useEffect(() => {
    if (!bodyNode) return undefined;
    const read = () => setSize({ width: Math.round(bodyNode.clientWidth), height: Math.round(bodyNode.clientHeight) });
    read();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(bodyNode);
    return () => observer.disconnect();
  }, [bodyNode]);
  useLayoutEffect(() => {
    const list = measureRef.current;
    if (!list || size.height <= 0) return;
    const heights = [...list.children].map((child) => child.getBoundingClientRect().height);
    const count = (limit) => { let sum = 0; let n = 0; for (const h of heights) { if (sum + h > limit + 0.5) break; sum += h; n += 1; } return n; };
    const all = count(size.height);
    // rules_global.list_limit: five at most here too; the line under them says how many are left.
    const fits = all === heights.length && heights.length <= HOME_TABLE_ROWS;
    setFit(fits ? heights.length : Math.min(count(size.height - MORE_LINE_PX), HOME_TABLE_ROWS));
  }, [rows, hidden, size.width, size.height]);
  const shown = Math.min(fit ?? HOME_TABLE_ROWS, rows.length);
  const more = rows.length - shown;
  return (
    <div ref={setBodyNode} data-home-compact-body="" className="relative min-h-0 flex-1 overflow-hidden">
      <ul ref={measureRef} aria-hidden="true" inert="" data-home-compact-measure="" className="pointer-events-none invisible absolute inset-x-0 top-0">{rows.map((row) => <CompactTransactionRow key={row.id} row={row} hidden={hidden} measure />)}</ul>
      <ul data-home-compact="" className="min-w-0">{rows.slice(0, shown).map((row) => <CompactTransactionRow key={row.id} row={row} hidden={hidden} />)}</ul>
      {more > 0 && (
        <button type="button" data-home-more="" onClick={() => onNavigate("TodaysTransactions")} className={`flex min-h-12 w-full items-center rounded-lg text-left text-[17px] font-button text-primary-alt ${FOCUS} focus-visible:outline-primary-ring`}>{t("home.moreSeeAll", { count: more })}</button>
      )}
    </div>
  );
}

function TransactionsCard({ seesSpent, rows, hidden, onNavigate, layout, rail = false, narrow = false }) {
  return (
    <section data-home-transactions="" aria-label={t("home.transactionsLink")} className={`flex min-w-0 flex-col rounded-[18px] border border-edge bg-white ${narrow ? "absolute inset-0 overflow-hidden" : ""} py-[17px] ${rail ? "px-[13px]" : "px-[21px]"}`}>
      <button type="button" data-home-transactions-head="" onClick={() => onNavigate("TodaysTransactions")} aria-label={t("home.transactionsLink")} className={`flex min-h-12 w-full min-w-0 items-start justify-between gap-3 rounded-lg text-left ${FOCUS} focus-visible:outline-primary-ring`}>
        {/* The title and See all sit exactly as on the Owed card beside it (its line height, and See all 11px up), so
            both cards' titles are on one line and each See all is on its title's line (sweep_30b point 38). */}
        <CardTitle as="span" tight data-home-transactions-title="" className="truncate leading-normal!">{t("home.transactionsLink")}</CardTitle>
        <span data-home-transactions-see-all="" className="-mt-[11px] inline-flex min-h-12 shrink-0 items-center whitespace-nowrap text-[17px] font-button text-primary">{t("home.seeAll")}</span>
      </button>
      {rows === null ? (
        <p className="py-2 text-[17px] text-slate-700">{t("home.tableLoadFailed")}</p>
      ) : rows.length === 0 ? (
        <p data-home-table-empty="" className="py-2 text-[17px] text-slate-700">{t("home.noTransactions")}</p>
      ) : narrow ? (
        <FittedCompactRows rows={rows} hidden={hidden} onNavigate={onNavigate} />
      ) : (
        <TransactionTable showSpent={seesSpent} rows={rows.slice(0, HOME_TABLE_ROWS)} amount={(pesewas) => <Amount pesewas={pesewas} hidden={hidden} />} compact layout={layout} maskedAmount={hidden ? <HiddenAmount /> : null} />
      )}
    </section>
  );
}

// rules_global.home_layout point 5 LATEST (phone): Today’s transactions with See all and the last three rows of today,
// in the row style of the list (24's TransactionRow; Hide amounts masks every amount, as the wide card does). The
// rows are those of the list for this person (no money spent without view_today_spent). None: no card.
function LatestTransactions({ rows, hidden, onNavigate }) {
  if (rows && rows.length === 0) return null;
  return (
    <section data-home-latest="" aria-label={t("home.transactionsLink")} className="flex min-w-0 flex-col gap-2 rounded-[18px] border border-edge bg-white px-[17px] pb-[15px] pt-1">
      <button type="button" data-home-latest-head="" onClick={() => onNavigate("TodaysTransactions")} aria-label={t("home.transactionsLink")} className={`flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-lg text-left ${FOCUS} focus-visible:outline-primary-ring`}>
        <CardTitle as="span" tight className="min-w-0">{t("home.transactionsLink")}</CardTitle>
        <span data-home-latest-see-all="" className="inline-flex min-h-12 shrink-0 items-center whitespace-nowrap text-[17px] font-button text-primary">{t("home.seeAll")}</span>
      </button>
      {rows === null ? (
        <p className="text-[17px] text-slate-700">{t("home.tableLoadFailed")}</p>
      ) : (
        <div role="list" aria-label={t("home.transactionsLink")} className="flex flex-col gap-2">
          {rows.slice(0, HOME_LATEST_ROWS).map((row) => <TransactionRow key={row.id} row={row} hidden={hidden} />)}
        </div>
      )}
    </section>
  );
}

// The width of one element, measured (not a window width): Home's lower row asks how much room it has.
// No ResizeObserver (tests, old browsers) reads as 0, which is the one-column layout.
function useMeasuredWidth() {
  const [node, setNode] = useState(null);
  const [width, setWidth] = useState(0);
  // Layout effect: the first read lands before the first paint, so Home never shows one column and then jumps to two.
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => setWidth(Math.round(node.getBoundingClientRect().width));
    read();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width];
}

// Today's transactions in the narrow (one third) column: one compact line per row, same rows and
// formatting as the table. Left: what it was (bold) with the time and the person as a grey helper line; right: the
// money in (green, +) with what went on credit under it, or the money spent (neutral, −).
function CompactTransactionRow({ row, hidden, measure = false }) {
  const view = describeWideRow(row);
  const amount = (pesewas) => <Amount pesewas={pesewas} hidden={hidden} />;
  const moneyIn = view.moneyInPesewas > 0;
  const spent = !moneyIn && view.spentPesewas > 0;
  const credit = !moneyIn && !spent && view.owedPesewas > 0;
  const line = compactLine(row, amount);
  return (
    <li {...(measure ? {} : { "data-wide-row": "", "data-home-row": "", "data-home-compact-row": "", "data-row-kind": row.kind, "data-row-id": row.id })} className="flex items-start justify-between gap-3 border-b border-edge-soft py-1.5 last:border-b-0">
      <span className="min-w-0">
        <span data-cell="what" className="block text-[17px] font-name leading-tight [overflow-wrap:break-word]"><WhatText text={view.title} masked={hidden ? <HiddenAmount /> : null} /></span>
        <span data-cell="when" className="block text-helper leading-tight text-slate-600"><time dateTime={new Date(row.timestamp).toISOString()}>{formatTime(row.timestamp)}</time>{view.person ? ` · ${view.person}` : ""}</span>
        {line && <span data-cell="what-line2" className="block text-helper leading-tight text-slate-600">{line}</span>}
      </span>
      <span className="shrink-0 text-right">
        {moneyIn && <span data-cell="money-in" className="block whitespace-nowrap text-[17px] font-amount text-status-money-in">+{amount(view.moneyInPesewas)}</span>}
        {spent && <span data-cell="spent" className="block whitespace-nowrap text-[17px] font-amount text-[#0F172A]">−{amount(view.spentPesewas)}</span>}
        {credit && <span data-cell="owed" className="block whitespace-nowrap text-[17px] font-amount text-[#0F172A]">{amount(view.owedPesewas)}</span>}
        {moneyIn && view.owedPesewas > 0 && <span data-cell="on-credit" className="block whitespace-nowrap text-helper leading-snug text-slate-600">{t("home.onCreditLine", { amount: "{amount}" }).split("{amount}").flatMap((part, index) => (index === 0 ? [part] : [<Fragment key={index}>{amount(view.owedPesewas)}</Fragment>, part]))}</span>}
      </span>
    </li>
  );
}

// layout comes from PosApp (layout.js, the one decision). Phone: the layout as built (unchanged).
// Wide (D1 on the sidebar, D6 on the rail): the same pieces in cards; only one strong green block
// (Money left; Sell is a button).
// transactionsPlacement: where the phone shows Today’s transactions (VITE_HOME_TRANSACTIONS, src/config/homeTransactions.js).
// setupCard: the owner's setup card (rules_global.setup_checklist, SetupChecklistSlot.jsx), full width: first on the phone
// Home, under the Sell and Money spent row on wide.
export default function Home({ onNavigate, notice = "", shopName, layout = PHONE_LAYOUT, newVersion = null, topNote = null, setupCard = null, transactionsPlacement = homeTransactionsPlacement() }) {
  const seesToday = useCan("view_today");
  const seesSpent = useCan("view_today_spent");
  // The Money spent button opens Spent money (record_expenses).
  const recordsSpent = useCan("record_expenses");
  // Every owner and salesperson has these three; a plan or the owner who may only look (viewer) can lack them.
  const sells = useCan("sell");
  const seesOwed = useCan("view_owed");
  const seesItems = useCan("view_items");
  const wide = layout.wide;
  const latest = !wide && transactionsPlacement === "latest";
  const range = useTodayRange();
  const [lowerRef, lowerWidth] = useMeasuredWidth();
  // Try again on a loading line that ran out of time: the figures are asked for afresh.
  const [attempt, setAttempt] = useState(0);
  const data = useLiveQuery(async () => {
    // rules_global.hide_amounts: the setting loads with the figures, so they never show before it is known.
    const [records, debts, reminderEvents, hideAmounts, customers] = await Promise.all([
      getFinancialTransactions(range),
      db.debts.where("status").equals("unpaid").toArray(),
      loadReminderEvents(),
      loadHideAmounts(),
      db.customers.toArray()
    ]);
    const transactions = seesSpent ? records : withoutMoneySpent(records);
    // A record that cannot be counted is left out and logged; it must not stop Home loading.
    const { totals, skipped } = summarizePosMoneySafely(transactions);
    const skippedIds = new Set(skipped.map(({ id }) => id));
    // The people behind Collect first, for the shared reminder check. The phone's one person is
    // urgentDebt (as before); wide Home adds the next one (urgentMore).
    const [urgentDebt = null, ...more] = getUrgentCustomerDebts(debts, new Date(), customers).slice(0, wide ? COLLECT_FIRST_WIDE : COLLECT_FIRST_PHONE);
    // The person key for the reminder log (stored values, as before; the sheet shows it through displayName).
    const personOf = (debt) => ({
      customerId: debt.customerId || (debts.find((row) => row.id === debt.debtId)?.customerId ?? ""),
      name: debt.customerName
    });
    const lastReminder = (person) => latestReminderAt(reminderEvents, { customerId: person.customerId, customerName: person.name });
    const urgentPerson = urgentDebt ? personOf(urgentDebt) : null;
    return {
      hideAmounts,
      totals,
      debtPesewas: getOutstandingDebtPesewas(debts),
      urgentDebt,
      urgentPerson,
      urgentLastReminderAt: urgentPerson ? lastReminder(urgentPerson) : 0,
      urgentMore: more.map((debt) => { const person = personOf(debt); return { debt, person, lastReminderAt: lastReminder(person) }; }),
      owed: summarizeOwedPeople(debts),
      uncounted: countUncountedInPeriod(skipped, range, transactions),
      // Wiring 22: the Connect my shop notice waits for the first sale.
      hasSale: Boolean(await db.transactions.where("type").equals("sale").first()),
      stock: await loadStockAttention(),
      table: wide || latest ? await loadHomeTable(transactions.filter(({ id }) => !skippedIds.has(id)), wide ? HOME_TABLE_LOADED_ROWS : HOME_LATEST_ROWS) : undefined
    };
  }, [range.start, range.end, wide, seesSpent, latest, attempt], null);
  // rules_global.reminders: every WhatsApp button goes through the shared check and records the reminder;
  // rules_global.whatsapp_links: it opens WhatsApp through the shared opener. rules_global.person_row:
  // WhatsApp and Call with any saved number; the text names the real shop, as on 32, 29/43 and Debt saved.
  const reminders = useReminderCheck();
  const onWhatsApp = (entry) => (event) => reminders.onReminder(event, {
    person: entry.person,
    lastReminderAt: entry.lastReminderAt,
    share: () => openWhatsApp({
      text: hasSavedPhone(entry.debt.phone) ? buildWhatsAppReminderText(entry.debt.customerName, entry.debt.amountPesewas, shopName) : null,
      phone: entry.debt.phone,
      title: t("collect.remindOnWhatsApp")
    })
  });
  const urgentDebt = data?.urgentDebt;
  const urgent = urgentDebt ? [
    { debt: urgentDebt, person: data.urgentPerson ?? { customerId: "", name: urgentDebt.customerName ?? "" }, lastReminderAt: data.urgentLastReminderAt ?? 0 },
    ...(wide ? data.urgentMore ?? [] : [])
  ] : [];
  // Hidden until the setting is known to be false (wiring 22 Hide amounts): a real amount never flashes.
  const hidden = data?.hideAmounts !== false;
  const toggleHidden = () => saveHideAmounts(!hidden).catch(() => {});
  const noticeLine = notice && <p role="status" className="rounded-xl border-2 border-status-green-900 bg-status-green-100 p-3 text-[17px] font-body text-status-green-950">{notice}</p>;
  const loading = <PosCard><TimedLoading text={t("home.loading")} onTryAgain={() => setAttempt((count) => count + 1)} /></PosCard>;
  const showConnect = useConnectNotice(Boolean(data?.hasSale));

  if (!wide) {
    // ROW: the last row of the Today card; someone with no Today card gets the row alone in a card.
    const transactionsRow = transactionsPlacement === "row" && seesToday ? <TransactionsRow onNavigate={onNavigate} /> : null;
    const hasTodayCard = seesSpent || seesToday;
    return (
      <PosPage style={{ paddingTop: 14 }} className="flex flex-col gap-3 px-4 sm:px-6">
        {newVersion}
        {topNote}
        {noticeLine}
        {setupCard}
        {!data ? loading : (
          <>
            {/* rules_global.home_layout points 1 to 4: the Today card, the actions row, Needs attention (only when
                needed), the Still owed card. */}
            <MoneyLeftBlock seesSpent={seesSpent} seesToday={seesToday} data={data} hidden={hidden} onToggleHidden={toggleHidden} footer={transactionsRow} />
            {transactionsRow && !hasTodayCard && <section data-home-transactions-row-card="" className="rounded-[18px] border border-edge bg-white px-[17px]">{transactionsRow}</section>}
            <Uncounted data={data} />
            <PhoneActions onNavigate={onNavigate} sells={sells} recordsSpent={recordsSpent} narrow={layout.narrow} />
            {latest && seesToday && <LatestTransactions rows={data.table ?? null} hidden={hidden} onNavigate={onNavigate} />}
            {seesItems && <StockNotice slim attention={data.stock} onNavigate={onNavigate} />}
            {/* "Nobody owes" (14 Nov 2026): no Owed card. */}
            {seesOwed && urgent.length > 0 && <OwedCard data={data} hidden={hidden} urgent={urgent} onNavigate={onNavigate} onWhatsApp={onWhatsApp} />}
            {/* rules_global.home_layout point 5: no separate Today’s transactions button any more (ROW or LATEST above). */}
            {/* layout_v2 point 10 (V2-3b): no My money button here; the Money slot of the bar opens it. */}
            {/* Last in the Home stack (wiring, 1 and 2 Dec 2026). */}
            {showConnect && <ConnectNotice onNavigate={onNavigate} />}
          </>
        )}
        {reminders.sheet}
      </PosPage>
    );
  }

  const sidebar = layout.mode === "sidebar";
  // Two columns (Owed 2/3, transactions 1/3) only when the row has at least HOME_TWO_COLUMN_MIN_PX.
  const twoColumns = sidebar && seesOwed && seesToday && urgent.length > 0 && lowerWidth >= HOME_TWO_COLUMN_MIN_PX;
  return (
    // Money on wide screens uses equal-width digits (wide_layout.sizes), so the whole page is tabular-nums.
    <PosPage wide rail={!sidebar} className="flex flex-col gap-5 tabular-nums">
      <div className="flex min-w-0 flex-col gap-1">
        <ScreenHeader title={t("home.title")} wide />
        {/* The rail has no room for the date under the shop name (D6): it sits on a row under the header. */}
        {!sidebar && <p data-home-date="" className="text-center text-helper font-body text-slate-600">{formatWeekdayDate(range.start)}</p>}
      </div>
      {newVersion}
      {/* rules_global.wide_v2 HOME ROW (owner 23 Dec 2026): Sell and Money spent directly under the title, above the setup
          card, so they are in the window at once; they do not wait for the figures. The same width and height; Sell is the
          primary look, Money spent the secondary; both 64px high. Without record_expenses Sell keeps its half. */}
      {(sells || recordsSpent) && <div data-home-actions="" className="grid grid-cols-2 gap-4">
        {sells && <SellButton wide onNavigate={onNavigate} className="h-16" />}
        {recordsSpent && <SpentButton wide onNavigate={onNavigate} className="h-16 whitespace-nowrap" />}
      </div>}
      {topNote}
      {noticeLine}
      {setupCard}
      {!data ? loading : (
        <>
          <div data-home-row-1="" className="flex flex-col empty:hidden">
            <MoneyLeftBlock seesSpent={seesSpent} seesToday={seesToday} data={data} hidden={hidden} onToggleHidden={toggleHidden} wide />
          </div>
          {seesItems && <StockNotice wide slim attention={data.stock} onNavigate={onNavigate} />}
          <Uncounted data={data} />
          {/* Row 2: Owed to you; row 3: Today's transactions full width (wiring 22 Home, 21 Nov 2026: five-digit
              amounts do not fit beside the Owed card at 17px). Nobody owes: the table is the only card. */}
          <div ref={lowerRef} data-home-row-2="" data-columns={twoColumns ? 2 : 1} className={twoColumns ? "grid min-h-[240px] grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-stretch gap-5" : "flex flex-col gap-5"}>
            {seesOwed && urgent.length > 0 && <OwedCard data={data} hidden={hidden} urgent={urgent} onNavigate={onNavigate} onWhatsApp={onWhatsApp} wide />}
            {!seesToday ? null : twoColumns ? (
              <div data-home-transactions-slot="" className="relative min-w-0">
                <TransactionsCard seesSpent={seesSpent} rows={data.table ?? null} hidden={hidden} onNavigate={onNavigate} layout={layout} rail={!sidebar} narrow />
              </div>
            ) : (
              <TransactionsCard seesSpent={seesSpent} rows={data.table ?? null} hidden={hidden} onNavigate={onNavigate} layout={layout} rail={!sidebar} />
            )}
          </div>
          {showConnect && <ConnectNotice wide onNavigate={onNavigate} />}
        </>
      )}
      {reminders.sheet}
    </PosPage>
  );
}
