import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { saveHideAmounts } from "../db/preferences.js";
import { useCan } from "../sync/role.js";
import { Amount, amountText, HideAmountsButton } from "./HiddenAmount.jsx";

// rules_global.profit_amount_colour: a profit is neutral #0F172A like every amount; a loss uses a real
// minus sign (U+2212), not a hyphen. Hidden amounts stay hidden.
function ProfitAmount({ pesewas, hidden }) {
  return pesewas < 0 && !hidden ? <>{"−"}<Amount hidden={hidden} pesewas={-pesewas} /></> : <Amount hidden={hidden} pesewas={pesewas} />;
}
import { posText as t } from "./i18n.js";
import { PHONE_LAYOUT } from "./layout.js";
import { POS_ROUTES, VIA_SIDEBAR } from "./routes.js";
import { loadMyMoneyReport } from "./myMoneyReport.js";
import { buildMyMoneyPeriod } from "./myMoneyPeriod.js";
import { OtherDatesRow, OtherDatesSheet, PERIOD_TEXT, RangeChip } from "./MyMoneyDates.jsx";
import { ProfitCountsRow, ProfitDetailsSheet } from "./ProfitDetails.jsx";
import { SalesBySeller, SoldEachDay, WhereMoneyWent } from "./MyMoneyBreakdowns.jsx";
import { loadStaffNames as defaultLoadStaffNames } from "./staffNames.js";
import { sellerBreakdown } from "./myMoneyBreakdowns.js";
import { formatDayMonthRange } from "../lib/formatDate.js";
import { ChoiceChip, PosBackButton, PosCard, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { phoneHeroSize, wideHeroSize, SECONDARY_TINT, SOFT_HERO, SOFT_HERO_LABEL } from "./softTile.js";
import { loadCombinedMoney as defaultLoadCombined, loadCombinedShops as defaultLoadShops, NO_COMBINED } from "./combinedMoney.js";
import { ShopRows, ShopSelector, shopLabel } from "./MyMoneyShops.jsx";
import { MoreDetailsRow } from "./MoreDetails.jsx";
import { currentShopName } from "../db/shops.js";
import { switchShop } from "../sync/shopSwitch.js";
import { startCombinedRefresh } from "../sync/combinedRefresh.js";

// Brief 3.11 / wiring screen 33. Money left is the soft hero, the same as Home (rules_global.soft_tiles,
// 24 Nov 2026); Where your money should be is a white card like the others (phone and wide); every other card is white with a thin border.
// No coloured left edge and no red or amber amounts (rules_global.left_edge_marker). Every figure follows the period except Owed to you and You owe suppliers.
export const MY_MONEY_PERIODS = [["day", "money.today"], ["week", "money.thisWeek"], ["month", "money.thisMonth"]];
const PERIOD_WORDS = { day: "money.periodToday", week: "money.periodThisWeek", month: "money.periodThisMonth" };
const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
// Soft look run 3 (rules_global.visual_system point 15c): the cards change only their outline, to the 1px
// #E2E8F0 hairline; 1px more padding keeps every line inside exactly where it was.
const cardClass = "min-w-0 rounded-[18px] border border-[#E2E8F0] bg-white px-[15px] py-[13px]";
// Wide (D7): one inner padding (24px inside the old 2px edge) and 8px-grid gaps for every card; neutral dark amounts at 700.
const WIDE_CARD = "min-w-0 rounded-[18px] border border-[#E2E8F0] bg-white p-[25px]";
const WIDE_AMOUNT = "whitespace-nowrap text-[40px] font-amount-big leading-tight text-[#0F172A]";
// Wide hero (D7): white card, 2px #CBD5E1 border, 20px radius, as on Home. Every wide card label is dark, name weight, 17px or more.
const WIDE_HERO_CARD = "rounded-[20px] border-2 border-[#CBD5E1] bg-white text-[#0F172A]";
const WIDE_LABEL = "text-[18px] font-name leading-snug text-[#0F172A]";
const WIDE_NOTE = "text-[17px] leading-snug";

// One label and amount on a line; the amount never wraps or shrinks. `tone` colours the whole row and
// makes the label the name weight (Debts paid, On credit; otherwise body): text only, no fill and no border.
function Row({ label, amountPesewas, hidden, tone = "", minus = false, ...rest }) {
  return (
    <p {...rest} className={`flex min-w-0 items-baseline justify-between gap-3 text-base sm:text-lg ${tone}`}>
      <span className={`min-w-0 ${tone ? "font-name" : "font-body"}`}>{label}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount">{minus && !hidden ? "−" : ""}<Amount hidden={hidden} pesewas={amountPesewas} /></strong>
    </p>
  );
}

// V2-5b (wiring 33 REGROUPED): a one-line plain title (the title style of the cards below it: not a button,
// not sticky) over its cards. A section with no card draws nothing: no heading, no placeholder. A later
// section is one more <MoneySection> in the phone list.
function MoneySection({ heading, children }) {
  if (!(Array.isArray(children) ? children : [children]).some(Boolean)) return null;
  return (
    <div data-my-money-section={heading} className="flex min-w-0 flex-col gap-2.5">
      <h2 className="whitespace-nowrap px-1 text-base font-name text-[#0F172A] sm:text-lg">{heading}</h2>
      {children}
    </div>
  );
}

function CardTitle({ children, amountPesewas, hidden, wide = false, stacked = wide }) {
  return (
    <div className={stacked ? "flex min-w-0 flex-col" : "flex min-w-0 flex-wrap items-baseline justify-between gap-x-3"}>
      <p className={wide ? "flex items-center gap-1 whitespace-nowrap text-[17px] font-name text-[#0F172A]" : "flex items-center gap-1 text-base font-name sm:text-lg"}>{children}</p>
      {amountPesewas !== undefined && <p className={wide ? "whitespace-nowrap text-2xl font-amount text-[#0F172A]" : "whitespace-nowrap text-xl font-amount"}><Amount hidden={hidden} pesewas={amountPesewas} /></p>}
    </div>
  );
}

// Back returns to the screen My money was opened from (Home, or the page under the Menu drawer, wiring
// 23); with nothing behind it, Home (wiring 33: Back to 22).
// layout comes from PosApp (layout.js, the one decision). D7 from 1024px (layout.wideMyMoney); below that
// the phone layout. On every wide screen (rail or sidebar) Back is not shown: the sidebar reaches every
// page (wide_layout.same_as_phone (b)).
// rules_global.combined_money part 1: a row tapped in All shops opens that shop on My money with the
// same period, handed over in the route parameters (the app remounts on a shop switch).
function startChoiceOf(params) {
  const kind = params?.moneyChoice?.kind;
  return typeof kind === "string" && kind ? params.moneyChoice : { kind: "day" };
}

export default function MyMoney({
  onNavigate, onBack = () => onNavigate("Home"), layout = PHONE_LAYOUT, loadStaffNames = defaultLoadStaffNames, params = {},
  loadShops = defaultLoadShops, loadCombined = defaultLoadCombined, switchTo = switchShop, startRefresh = startCombinedRefresh
}) {
  const wide = layout.wideMyMoney;
  const w = (wideClasses, phoneClasses = "") => (wide ? wideClasses : phoneClasses);
  const card = wide ? WIDE_CARD : cardClass;
  const note = (phoneClasses) => (wide ? WIDE_NOTE : phoneClasses);
  // The period showing: one of the three buttons, or a range from Other dates (Yesterday, Last week,
  // Last month or picked dates, then `custom` is {from, to}). Not remembered after leaving (default Today).
  const [choice, setChoice] = useState(() => startChoiceOf(params));
  // The button an X on the range chip returns to.
  const [lastButton, setLastButton] = useState(() => (PERIOD_WORDS[startChoiceOf(params).kind] ? startChoiceOf(params).kind : "day"));
  // rules_global.combined_money: All shops | this shop, for an owner with 2 or more shops only (NO_COMBINED
  // otherwise: no selector, and nothing but this phone's list of shops is read).
  const [shopsInfo, setShopsInfo] = useState(NO_COMBINED);
  const [view, setView] = useState("shop");
  const [combined, setCombined] = useState(null);
  const [combinedReads, setCombinedReads] = useState(0);
  useEffect(() => {
    let live = true;
    loadShops().then((info) => { if (live) setShopsInfo(info ?? NO_COMBINED); }, () => {});
    return () => { live = false; };
  }, [loadShops]);
  const allShops = shopsInfo.combine && view === "all";
  const [sheetOpen, setSheetOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const period = choice.kind;
  const isButtonPeriod = Boolean(PERIOD_WORDS[period]);
  // The day the report is for is fixed when the period is chosen, so the screen does not re-read at midnight.
  const now = useMemo(() => new Date(), [choice]);
  // M2a item 1: one period object {from, to, start, end} on the local date for every figure.
  const periodObject = useMemo(() => buildMyMoneyPeriod(choice.kind, now, choice.custom), [choice, now]);
  const report = useLiveQuery(() => loadMyMoneyReport({ period: periodObject, now }), [periodObject.kind, periodObject.start, periodObject.end], null);
  const periodWords = isButtonPeriod ? t(PERIOD_WORDS[period]) : "";
  // A range: the chip and the headers show its dates (1 Nov – 14 Nov), never today / this week / this month.
  const rangeDates = isButtonPeriod ? "" : formatDayMonthRange(periodObject.from, periodObject.to, now);
  const chooseButton = (value) => { setLastButton(value); setChoice({ kind: value }); };
  const chooseRange = (kind, custom) => { setSheetOpen(false); setChoice(custom ? { kind, custom } : { kind }); };
  // All shops (part 7): read outside the live query, when All shops opens, when the period changes and
  // after each refresh. Figures of another period are never shown under this period's header.
  useEffect(() => {
    if (!allShops) return undefined;
    let live = true;
    loadCombined({ period: periodObject, shops: shopsInfo.shops, openId: shopsInfo.openId, listedIds: shopsInfo.listedIds, sessionShops: shopsInfo.sessionShops })
      .then((next) => { if (live) setCombined(next); }, (error) => console.warn("All shops could not be read.", error?.message ?? error));
    return () => { live = false; };
  }, [allShops, periodObject.start, periodObject.end, shopsInfo, combinedReads, loadCombined]);
  const shownCombined = allShops && combined?.period?.start === periodObject.start && combined?.period?.end === periodObject.end ? combined : null;
  // Part 6: when All shops is chosen (not when the period changes), a pull-only refresh of each other
  // included shop, one at a time; each one done reads the figures again. Leaving the screen or choosing
  // the open shop stops the queue. refreshing: { shopId: "updating" | "failed" } for the rows' lines.
  const [refreshing, setRefreshing] = useState({});
  const refreshIds = allShops && combined ? combined.rows.filter((row) => !row.reason && !row.open).map((row) => row.id).join(" ") : "";
  useEffect(() => {
    if (!refreshIds) return undefined;
    const queue = startRefresh(refreshIds.split(" "), {
      openId: shopsInfo.openId,
      onShop: (shopId, status) => {
        setRefreshing((current) => {
          const next = { ...current };
          if (status === "done") delete next[shopId];
          else next[shopId] = status;
          return next;
        });
        if (status === "done") setCombinedReads((count) => count + 1);
      }
    });
    return () => {
      queue.stop();
      setRefreshing({});
    };
  }, [refreshIds, shopsInfo.openId, startRefresh]);
  const ready = allShops ? Boolean(shownCombined) : Boolean(report);
  const summary = allShops ? shownCombined?.summary : report?.summary;
  const uncounted = allShops ? shownCombined?.uncounted : report?.uncounted;
  // Hidden until the setting is known to be false: a real amount never flashes.
  const hidden = (report?.hideAmounts ?? shownCombined?.hideAmounts) !== false;
  const shouldBeTotal = summary ? summary.cashShouldHave + summary.momoShouldHave - summary.spentUnrecorded : 0;
  const toggleHidden = () => saveHideAmounts(!hidden).catch(() => {});
  // Profit figures need view_profit as well as the screen's view_reports (and the Settings switch).
  const canViewProfit = useCan("view_profit");
  const showProfit = canViewProfit && Boolean(report?.showProfit);
  const showCombinedProfit = canViewProfit && shownCombined?.showProfit === true;
  // The profit block (one shop or All shops): the counted card only when N is at least 1, and the
  // Estimated profit figure ({ amount, method }) from rules_global.blended_profit.
  const items = allShops ? shownCombined?.itemProfit ?? null : (report?.itemProfit?.countedLines > 0 ? report.itemProfit : null);
  // A report without the figure (loadMyMoneyReport always gives it) shows the cash-based summary.profit.
  const cashFigure = (figures) => (figures?.summary ? { amount: figures.summary.profit, method: "cash" } : null);
  const estimated = allShops ? shownCombined?.estimated ?? cashFigure(shownCombined) : report?.estimatedProfit ?? cashFigure(report);
  const profitBlock = (allShops ? showCombinedProfit : showProfit) && Boolean(estimated);
  const countsText = !items ? "" : items.countedLines < items.totalLines
    ? t("money.profitCounts", { counted: items.countedLines, total: items.totalLines })
    : items.totalLines === 1 ? t("money.profitCountsOne") : t("money.profitCountsAll", { total: items.totalLines });
  const openName = shopLabel(currentShopName(), false);
  // Part 3: a row selects its shop. The open shop's row shows it here; another shop is opened (the
  // second segment is always the open shop) on My money with the same period.
  const chooseShopRow = (row) => {
    if (row.open) {
      setView("shop");
      return;
    }
    switchTo(row.id, { startRoute: { route: POS_ROUTES.MyMoney, params: { moneyChoice: choice } } })
      .catch((error) => console.warn("The shop could not be opened.", error?.message ?? error));
  };
  const titleRow = (
      <div data-title-row="" className="flex items-center gap-3">
        {!layout.wide && <PosBackButton onClick={onBack} aria-label={t("money.back")} />}
        <h1 id={shopsInfo.combine ? "my-money-title" : undefined} className={layout.wide ? "min-w-0 text-[30px] font-title leading-tight" : "min-w-0 text-xl font-title sm:text-2xl"}>{t("money.title")}</h1>
        <HideAmountsButton hidden={hidden} onToggle={toggleHidden} disabled={!ready} className={`border-transparent ${SECONDARY_TINT} ${w("ml-0", "ml-auto")}`} />
      </div>
  );
  // Wiring 33 SALES BY SELLER: owners only (a salesperson has no view_reports and never reaches 33);
  // drawn only when two or more real names have sales (Name not recorded never counts). The Total is
  // the Sales figure of the profit card.
  const canSeeSellers = useCan("view_reports");
  const [staffNames, setStaffNames] = useState(null);
  useEffect(() => {
    if (!canSeeSellers) return undefined;
    let live = true;
    loadStaffNames().then((names) => { if (live) setStaffNames(names); }, () => {});
    return () => { live = false; };
  }, [canSeeSellers, loadStaffNames]);
  const sellers = useMemo(() => (canSeeSellers && report?.summary ? sellerBreakdown(report.salesBySeller ?? [], {
    ownerId: report.ownerId,
    names: new Map([...(report.sellerNames ?? []), ...(staffNames ?? [])]),
    sales: report.summary.sales,
    you: t("money.you"),
    anotherPerson: t("money.anotherPerson"),
    notRecorded: t("money.nameNotRecorded")
  }) : null), [canSeeSellers, report, staffNames]);
  const showSellers = Boolean(sellers && sellers.nameCount >= 2);

  return (
    // Wide layout (D7): the title with the period selector at the top right; Money left and
    // the profit card side by side; the three cards Money in, Money spent and Where your money should be
    // in one row; then the two balance tiles. Same content and order of reading as the phone.
    <PosPage wide={layout.wide} rail={layout.mode === "rail"} style={layout.wide ? undefined : { paddingTop: 10 }} className={`${w("grid min-h-0 grid-cols-2 content-start items-stretch gap-5", "flex flex-col gap-2.5")} ${layout.wide ? "tabular-nums" : ""}`}>
      <div data-wide-header="" className={w("col-span-2 flex flex-row items-center justify-between gap-5", "flex flex-col gap-2.5")}>
      {/* Combined money part 1: the selector under the title row on the phone; on wide it sits under the
          title, beside the period choice. */}
      {shopsInfo.combine ? (
        <div data-title-block="" className={w("flex min-w-0 flex-1 flex-col gap-3", "flex flex-col gap-2.5")}>
          {titleRow}
          <ShopSelector view={view} openName={openName} labelledBy="my-money-title" onChoose={setView} className={w("max-w-[480px]")} />
        </div>
      ) : titleRow}

      {/* (0) Today / This week / This month: three equal buttons, 16px, one line each at 340px. With Inter
          the labels are tracking-tight so "This month" keeps 4px or more free on each side at 340px.
          While a range shows, none is highlighted and the chip with its dates sits above them; the quiet
          Other dates row sits under them (wiring 33 CUSTOM DATE RANGE). */}
      <div data-period-choice="" className={`flex min-w-0 flex-col gap-1 ${w("w-[420px] shrink-0")}`}>
        {!isButtonPeriod && <RangeChip dates={rangeDates} onClear={() => chooseButton(lastButton)} />}
        <div data-periods="" className="grid grid-cols-3 gap-1 sm:gap-2" role="group" aria-label={t("money.choosePeriod")}>
          {MY_MONEY_PERIODS.map(([value, label]) => (
            <ChoiceChip kind="view" key={value} tick={false} selected={period === value} onClick={() => chooseButton(value)} className={`h-11 whitespace-nowrap px-0 ${PERIOD_TEXT} sm:h-[52px]`}>{t(label)}</ChoiceChip>
          ))}
        </div>
        <OtherDatesRow onOpen={() => setSheetOpen(true)} />
      </div>
      </div>
      {sheetOpen && <OtherDatesSheet wide={wide} onChoose={chooseRange} onClose={() => setSheetOpen(false)} />}

      {!ready ? (
        <PosCard className={w("col-span-2")}><p className="text-base font-body">{t("money.loading")}</p></PosCard>
      ) : null}
      {ready && (() => {
          // V2-5b: every card is built once here. Wide keeps today's order (hero, cards in a row, profit,
          // balances); the phone puts the same cards under four headings (MoneySection).
          {/* (1) The soft hero; on wide it is the full row 1 (one shop and All shops, blended_profit build
              decision 1: the profit block comes under the money cards). */}
          const heroEl = (<section data-block="money-left" className={`amount-fit-container ${wide ? WIDE_HERO_CARD : `${SOFT_HERO} px-4 py-3`} ${w("order-1 col-span-2 flex flex-col justify-start gap-2 p-6", "amount-fit-hero")}`}>
            <p className={wide ? WIDE_LABEL : `text-base font-name sm:text-lg ${SOFT_HERO_LABEL}`}>{isButtonPeriod ? t("money.moneyLeft", { period: periodWords }) : t("money.moneyLeftRange", { dates: rangeDates })}</p>
            <p className={wide ? "whitespace-nowrap text-[56px] font-amount-big leading-tight" : "amount-fit font-amount-big leading-tight"} style={hidden ? undefined : { fontSize: (wide ? wideHeroSize : phoneHeroSize)(summary.moneyLeft) }}><Amount hidden={hidden} pesewas={summary.moneyLeft} /></p>
            <p className={`${note("text-sm leading-snug sm:text-base")} ${wide ? "text-[#0F172A]" : SOFT_HERO_LABEL}`}>{t("money.moneyInMinusSpent")}</p>
          </section>);

          // Combined money parts 3 and 5: the one note under the total, then a row per shop.
          const shopRowsEl = allShops && (
            <div data-all-shops-rows="" className={`flex min-w-0 flex-col gap-2 ${w("order-2 col-span-2")}`}>
              <p data-all-shops-note="" className={`px-1 leading-snug text-[#475569] ${wide ? "text-[17px]" : "text-[15px]"}`}>{t("money.allShopsNote")}</p>
              <ShopRows rows={shownCombined.rows} refresh={refreshing} hidden={hidden} wide={wide} now={now} onChoose={chooseShopRow} />
            </div>
          );

          const uncountedEl = (uncounted?.sales > 0 || uncounted?.other > 0) && (
            <div className={`flex flex-col gap-0.5 px-1 ${w("order-3 col-span-2")}`}>
              {uncounted.sales > 0 && <p className={wide ? "text-[17px] text-slate-700" : "text-sm text-slate-700 sm:text-base"}>{uncounted.sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncounted.sales })}</p>}
              {uncounted.other > 0 && <p className={wide ? "text-[17px] text-slate-700" : "text-sm text-slate-700 sm:text-base"}>{uncounted.other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncounted.other })}</p>}
            </div>
          );

          // (2) Money in: Cash + MoMo = Money in. Under a thicker line, Debts paid (already inside Cash
          // and MoMo, never added again) and On credit (= Given on credit on 24, not money received);
          // each row only when above zero.
          const moneyInCard = (
            <section data-card="money-in" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              <CardTitle wide={wide} hidden={hidden} amountPesewas={summary.moneyIn}>{t("money.moneyIn")}</CardTitle>
              <Row data-row="cash-in" label={t("money.cash")} hidden={hidden} amountPesewas={summary.cashIn} />
              <Row data-row="momo-in" label={t("money.momo")} hidden={hidden} amountPesewas={summary.momoIn} />
              {(summary.collectedIn > 0 || summary.givenOnCredit > 0 || summary.corrected > 0) && (
                <div data-line="money-in-extras" className="mt-1 flex flex-col gap-1 border-t-[3px] border-slate-300 pt-1.5">
                  {summary.collectedIn > 0 && <Row data-row="debts-paid" tone="text-emerald-900" label={t("money.debtsPaid")} hidden={hidden} amountPesewas={summary.collectedIn} />}
                  {summary.givenOnCredit > 0 && <Row data-row="on-credit" tone="text-[#475569]" label={t("money.onCredit")} hidden={hidden} amountPesewas={summary.givenOnCredit} />}
                  {/* money_rules.corrected: debts lowered by a correction in the period; not money, never in the total. */}
                  {summary.corrected > 0 && <Row data-row="corrected" tone="text-[#475569]" label={t("money.corrected")} hidden={hidden} amountPesewas={summary.corrected} />}
                </div>
              )}
            </section>);

          // (3) Money spent: Paid in cash + Paid by MoMo + Method not recorded = Money spent.
          const moneySpentCard = (
            <section data-card="money-spent" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              <CardTitle wide={wide} hidden={hidden} amountPesewas={summary.moneySpent}>{t("money.moneySpent")}</CardTitle>
              <Row data-row="cash-spent" label={t("money.paidInCash")} hidden={hidden} amountPesewas={summary.spentCash} />
              <Row data-row="momo-spent" label={t("money.paidByMomo")} hidden={hidden} amountPesewas={summary.spentMomo} />
              {summary.spentUnrecorded > 0 && <Row data-row="unrecorded-spent" label={t("money.methodNotRecorded")} hidden={hidden} amountPesewas={summary.spentUnrecorded} />}
            </section>);

          // (4) Where your money should be, this period only.
          const shouldCard = (
            <section data-card="should-have-left" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              {/* The total (Cash + MoMo) is on its own line under the heading, on the phone and on wide. */}
              <CardTitle wide={wide} stacked hidden={hidden} amountPesewas={shouldBeTotal}>{t("money.shouldHaveLeft")}</CardTitle>
              <Row data-row="cash-left" label={t("money.cash")} hidden={hidden} amountPesewas={summary.cashShouldHave} />
              <Row data-row="momo-left" label={t("money.momo")} hidden={hidden} amountPesewas={summary.momoShouldHave} />
              {summary.spentUnrecorded > 0 && <Row data-row="unrecorded-left" minus label={t("money.methodNotRecorded")} hidden={hidden} amountPesewas={summary.spentUnrecorded} />}
              <p className={`${note("text-sm leading-snug sm:text-base")} text-slate-700`}>{t("money.shouldHaveLeftCaption")}</p>
            </section>);

          // (5) The profit block follows the period: ONE two-card block for one shop and for All shops
          // (rules_global.blended_profit, build decision 1). "Profit from items (counted)" only when at
          // least one line is counted (N of M; an unknown cost never zero), then Estimated profit. On wide
          // the block is a row of two equal cards under the money cards; Estimated profit alone spans it.
          // One shop: the N of M line opens Profit details. All shops: it is not tappable (Profit details
          // is one shop's).
          const profitEl = profitBlock && (
            <div data-all-shops-profit={allShops ? "" : undefined} data-profit-block="" className={`grid min-w-0 ${w(`order-5 col-span-2 items-stretch gap-6 ${items ? "grid-cols-2" : "grid-cols-1"}`, "gap-2.5")}`}>
              {items && (
                <section data-card={allShops ? "profit-items" : "profit"} data-profit-view="items" className={`amount-fit-container flex min-w-0 flex-col ${w("justify-start gap-2", "gap-1")} ${card}`}>
                  <p className={`text-lg font-name ${wide ? "text-[#0F172A]" : ""}`}>{t("money.profitFromItems")}</p>
                  <p className={wide ? WIDE_AMOUNT : "amount-fit font-amount-big leading-tight text-[#0F172A]"}><ProfitAmount hidden={hidden} pesewas={items.profitPesewas} /></p>
                  {allShops ? (
                    <p data-profit-counts="" className="text-[17px] font-name leading-snug text-[#0F172A]">{countsText}</p>
                  ) : (
                    // Wiring 33 PROFIT DETAILS: the line opens the sheet (also when every line is counted).
                    <ProfitCountsRow onOpen={() => setDetailsOpen(true)}>{countsText}</ProfitCountsRow>
                  )}
                  {items.countedLines < items.totalLines && (
                    <>
                      <p className="text-[15px] font-body leading-snug text-[#475569]">{t("money.profitGuess")}</p>
                      {/* Wiring 33 PROFIT COST BUTTON: one shop only, while a current item in the period has no cost. */}
                      {!allShops && report.profitDetails?.canAddCosts && <PosSecondaryButton type="button" data-add-costs="" onClick={() => onNavigate("MyItems")} className={`mt-1 ${w("w-full max-w-[240px]", "w-full")}`}>{t("money.addCosts")}</PosSecondaryButton>}
                    </>
                  )}
                </section>
              )}
              <section data-card={allShops ? "profit-estimated" : "profit"} data-profit-view="estimated" data-profit-method={estimated.method} className={`amount-fit-container flex min-w-0 flex-col ${w("justify-start gap-2", "gap-0.5")} ${card}`}>
                <p className={`text-lg font-name ${wide ? "text-[#0F172A]" : ""}`}>{t("money.estimatedProfit")}</p>
                <p className={wide ? WIDE_AMOUNT : "amount-fit font-amount-big leading-tight text-[#0F172A]"}><ProfitAmount hidden={hidden} pesewas={estimated.amount} /></p>
                {/* Build decision 3: the sum line only under the cash-based figure (it would be wrong under a blended one). */}
                {estimated.method === "cash" && (
                  <p className={`break-words ${note("text-sm leading-snug sm:text-base")} text-slate-800`}>{summary.corrected > 0
                    ? amountText("money.profitSumCorrected", { sales: summary.sales, stock: summary.stockBought, other: summary.otherCosts, corrected: summary.corrected }, hidden)
                    : amountText("money.profitSum", { sales: summary.sales, stock: summary.stockBought, other: summary.otherCosts }, hidden)}</p>
                )}
                {/* The four-week average (one shop, This week) is a cash-based figure: only beside one. */}
                {!allShops && estimated.method === "cash" && report.averageProfitPesewas !== null && period === "week" && (
                  <p className={`${note("text-sm leading-snug sm:text-base")} text-slate-800`}>{amountText("money.averageFourWeeks", { amount: report.averageProfitPesewas }, hidden)}</p>
                )}
              </section>
            </div>
          );
          const detailsSheet = !allShops && detailsOpen && showProfit && report.profitDetails && report.itemProfit?.countedLines > 0 && (
            <ProfitDetailsSheet
              details={report.profitDetails}
              profitPesewas={report.itemProfit.profitPesewas}
              period={isButtonPeriod ? capitalize(periodWords) : rangeDates}
              hidden={hidden}
              wide={wide}
              onAddCost={(itemId) => { setDetailsOpen(false); onNavigate("EditItem", { itemId }); }}
              onClose={() => setDetailsOpen(false)}
            />
          );

          // (6) Balances right now: they do not change with the period. Not in All shops (part 2): they,
          // Sold each day, Where the money went and Sales by seller belong to one shop.
          const tilesEl = !allShops && (
          <div data-tiles="" className={`grid min-w-0 grid-cols-2 ${w("order-5 col-span-2 gap-6", "gap-2")}`}>
            {[
              ["PeopleWhoOweYou", "money.owedToYou", report.debtPesewas, "money.seeWho"],
              ["YouOweSuppliers", "money.supplierBalances", report.supplierBalancePesewas, "money.seeList"]
            ].map(([route, label, pesewas, link]) => wide ? (
              // Wide (D7): a white card with the label, the amount and a full-width 52px outlined button; the whole card opens the screen too.
              <div key={route} data-link-card={route} onClick={() => onNavigate(route)} className="amount-fit-container flex min-w-0 cursor-pointer flex-col gap-3 rounded-[18px] border border-[#E2E8F0] bg-white p-[25px] text-slate-950">
                <span className={WIDE_LABEL}>{t(label)}</span>
                <span className={`block ${WIDE_AMOUNT}`}><Amount hidden={hidden} pesewas={pesewas} /></span>
                <button type="button" aria-label={`${t(link)}: ${t(label)}`} onClick={(event) => { event.stopPropagation(); onNavigate(route); }} className={`h-[52px] w-full rounded-[14px] ${SECONDARY_TINT} text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800`}>{t(link)}</button>
              </div>
            ) : (
              // Wiring 33 BACK FROM OWED AND SUPPLIERS: on the phone, Back from 32 or 46 returns here (routes.js
              // VIA_SIDEBAR). The rail also draws these tiles and is wide, so it is unchanged.
              <button key={route} type="button" onClick={() => (layout.wide ? onNavigate(route) : onNavigate(route, { [VIA_SIDEBAR]: true }))} className={`amount-fit-container min-w-0 rounded-[16px] border-2 border-transparent ${SECONDARY_TINT} text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 px-2.5 py-2 sm:px-3`}>
                <span className="min-w-0">
                  <span className="block text-[15px] font-name leading-snug sm:text-[17px]">{t(label)}</span>
                  <span className="amount-fit block font-amount leading-tight text-[#0F172A]"><Amount hidden={hidden} pesewas={pesewas} /></span>
                  <span className="block text-base font-button text-emerald-900 sm:text-[17px]">{t(link)}</span>
                </span>
              </button>
            ))}
          </div>);

          // (7) MY MONEY 2: after the existing cards, Sold each day first. Wide: Sold each day full width
          // in its own row; then one row of two equal white cards (Where the money went and Sales by
          // seller); Where the money went alone is one card at most 640px. Not part of the four sections.
          // V2-5b: on the phone each of the three sits in its section (Where the money went in Money, Sold
          // each day and Sales by seller in Sales); the same conditions as before.
          const soldEl = !allShops && <SoldEachDay key={`${periodObject.from}|${periodObject.to}`} daily={report.dailySales} hidden={hidden} wide={wide} className={w("order-6 col-span-2")} />;
          const wentEl = !allShops && <WhereMoneyWent spending={report.spending} hidden={hidden} wide={wide} className={w(showSellers ? "" : "w-full max-w-[640px]")} />;
          const sellersEl = !allShops && showSellers && <SalesBySeller breakdown={sellers} hidden={hidden} wide={wide} />;
          const moreEl = !allShops && (<>
          {soldEl}
          <div data-my-money-2="" className={`min-w-0 ${w(`order-7 col-span-2 gap-6 ${showSellers ? "grid grid-cols-2 items-stretch" : "flex"}`, "flex flex-col gap-2.5")}`}>
            {wentEl}
            {sellersEl}
          </div>
          </>);

          // Wide keeps today's My money: the three method cards in one row, no headings.
          if (wide) {
            return (
              <>
                {heroEl}{shopRowsEl}{uncountedEl}
                <div data-method-cards="" className="grid min-w-0 order-4 col-span-2 grid-cols-3 gap-6">{moneyInCard}{moneySpentCard}{shouldCard}</div>
                {profitEl}{detailsSheet}{tilesEl}{moreEl}
              </>
            );
          }
          // Phone (V2-5b, wiring 33 REGROUPED): Money, Sales, Profit, Owed. A section with no card draws nothing.
          return (
            <>
              <MoneySection heading={t("nav.money")}>{heroEl}{shopRowsEl}{uncountedEl}{moneySpentCard}{wentEl}{shouldCard}</MoneySection>
              <MoneySection heading={t("money.sectionSales")}>{moneyInCard}{soldEl}{sellersEl}</MoneySection>
              <MoneySection heading={t("money.sectionProfit")}>{profitEl}</MoneySection>
              <MoneySection heading={t("nav.owed")}>{tilesEl}</MoneySection>
              {detailsSheet}
            </>
          );
      })()}
      {/* rules_global.analysis_screens point 1: the last row of the page. Its screens are of the open shop,
          so it is not under All shops. */}
      {ready && !allShops && <MoreDetailsRow onOpen={() => onNavigate("MoreDetails")} className={w("order-8 col-span-2 max-w-[420px]")} />}
    </PosPage>
  );
}
