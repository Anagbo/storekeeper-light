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
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { ProfitCountsRow, ProfitDetailsSheet } from "./ProfitDetails.jsx";
import { SalesByShop, SalesBySeller, SoldEachDay, WhereMoneyWent } from "./MyMoneyBreakdowns.jsx";
import { loadStaffNames as defaultLoadStaffNames } from "./staffNames.js";
import { sellerBreakdown } from "./myMoneyBreakdowns.js";
import { PosCard, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { phoneHeroSize, wideHeroSize, SECONDARY_TINT, SOFT_HERO, SOFT_HERO_LABEL } from "./softTile.js";
import { loadCombinedMoney as defaultLoadCombined, loadCombinedShops as defaultLoadShops, NO_COMBINED, showShopRow } from "./combinedMoney.js";
import { ShopDropdown, ShopRows, shopLabel } from "./MyMoneyShops.jsx";
import { EXPORT_WIDTH_PX, ExportButtons } from "./ExportButtons.jsx";
import { MoreDetailsRow } from "./MoreDetails.jsx";
import { currentShopName } from "../db/shops.js";
import { switchShop } from "../sync/shopSwitch.js";
import { startCombinedRefresh } from "../sync/combinedRefresh.js";

// Brief 3.11 / wiring screen 33. Money left is the soft hero, the same as Home (rules_global.soft_tiles,
// 24 Nov 2026); Where your money should be is a white card like the others (phone and wide); every other card is white with a thin border.
// No coloured left edge and no red or amber amounts (rules_global.left_edge_marker). Every figure follows the period except Owed to you and You owe suppliers.
const PERIOD_WORDS = { day: "money.periodToday", week: "money.periodThisWeek", month: "money.periodThisMonth" };
const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
// Soft look run 3 (rules_global.visual_system point 15c): the cards change only their outline, to the 1px
// #E2E8F0 hairline; 1px more padding keeps every line inside exactly where it was.
const cardClass = "min-w-0 rounded-[18px] border border-edge bg-white px-[15px] py-[13px]";
// Wide (D7): one inner padding (24px inside the old 2px edge) and 8px-grid gaps for every card; neutral dark amounts at 700.
const WIDE_CARD = "min-w-0 rounded-[18px] border border-edge bg-white p-[25px]";
const WIDE_AMOUNT = "whitespace-nowrap text-[40px] font-amount-big leading-tight text-[#0F172A]";
// Wide hero (D7): white card, 2px #CBD5E1 border, 20px radius, as on Home. Every wide card label is dark, name weight, 17px or more.
const WIDE_HERO_CARD = "rounded-[20px] border-2 border-edge-strong bg-white text-[#0F172A]";
const WIDE_NOTE = "text-[17px] leading-snug";

// One label and amount on a line; the amount never wraps or shrinks. The label is grey and the value heavier
// (rules_global.screen_hierarchy 2c). `tone` colours the whole row and makes the label the name weight (Debts paid,
// On credit; otherwise body): text only, no fill and no border.
// 40px at least, so every second one reads as a band (rules_global.row_stripes point 5); the rows stand in <Rows>.
const Rows = ({ children }) => <div className="row-stripes flex min-w-0 flex-col">{children}</div>;
function Row({ label, amountPesewas, hidden, tone = "", minus = false, ...rest }) {
  return (
    <p {...rest} className={`flex min-h-10 min-w-0 items-center justify-between gap-3 text-[17px] sm:text-lg ${tone}`}>
      <span className={`min-w-0 ${tone ? "font-name" : "font-body text-[#475569]"}`}>{label}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount">{minus && !hidden ? "−" : ""}<Amount hidden={hidden} pesewas={amountPesewas} /></strong>
    </p>
  );
}

// V2-5b (wiring 33 REGROUPED): the shared one-line section heading (not a button, not sticky) over its cards. A
// section with no card draws nothing: no heading, no placeholder. A later section is one more <MoneySection> in
// the phone list.
function MoneySection({ heading, children }) {
  if (!(Array.isArray(children) ? children : [children]).some(Boolean)) return null;
  return (
    <div data-my-money-section={heading} className="flex min-w-0 flex-col">
      <SectionHeading className="whitespace-nowrap">{heading}</SectionHeading>
      <div className="flex min-w-0 flex-col gap-2.5">{children}</div>
    </div>
  );
}

// The card title and, beside or under it, the card's total.
function TitleAndTotal({ children, amountPesewas, hidden, wide = false, stacked = wide }) {
  return (
    <div className={stacked ? "flex min-w-0 flex-col" : "flex min-w-0 flex-wrap items-baseline justify-between gap-x-3"}>
      <CardTitle as="p" tight={wide}>{children}</CardTitle>
      {amountPesewas !== undefined && <p className={wide ? "whitespace-nowrap text-2xl font-amount text-[#0F172A]" : "whitespace-nowrap text-xl font-amount"}><Amount hidden={hidden} pesewas={amountPesewas} /></p>}
    </div>
  );
}

// The phone has no Back: My money is a tab, like Sell (sweep_30b point 22); the phone's own back still works.
// layout comes from PosApp (layout.js, the one decision). D7 from 1024px (layout.wideMyMoney); below that
// the phone layout. On a wide screen (rail or sidebar) Back returns to the screen My money was opened from and
// follows the one rule of the shell (wide_v2 H, ScreenHeader): not when the sidebar opened the page.
// rules_global.combined_money part 1: a row tapped in All shops opens that shop on My money with the
// same period, handed over in the route parameters (the app remounts on a shop switch).
export default function MyMoney({
  onNavigate, onBack = () => onNavigate("Home"), layout = PHONE_LAYOUT, loadStaffNames = defaultLoadStaffNames, params = {},
  loadShops = defaultLoadShops, loadCombined = defaultLoadCombined, switchTo = switchShop, startRefresh = startCombinedRefresh
}) {
  const wide = layout.wideMyMoney;
  const w = (wideClasses, phoneClasses = "") => (wide ? wideClasses : phoneClasses);
  const card = wide ? WIDE_CARD : cardClass;
  const note = (phoneClasses) => (wide ? WIDE_NOTE : phoneClasses);
  // The period showing (default Today), shared with How my stock fared.
  const periodChoice = usePeriodChoice(params);
  const { choice, isButtonPeriod, now, periodObject, rangeDates } = periodChoice;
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
  const report = useLiveQuery(() => loadMyMoneyReport({ period: periodObject, now }), [periodObject.kind, periodObject.start, periodObject.end], null);
  const periodWords = isButtonPeriod ? t(PERIOD_WORDS[period]) : "";
  const chooseRange = (kind, custom) => { setSheetOpen(false); periodChoice.chooseRange(kind, custom); };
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
  // Part 3: a row selects its shop. The open shop's row shows it here; another shop is opened on My money
  // with the same period.
  const chooseShopRow = (row) => {
    if (row.open) {
      setView("shop");
      return;
    }
    switchTo(row.id, { startRoute: { route: POS_ROUTES.MyMoney, params: { moneyChoice: choice } } })
      .catch((error) => console.warn("The shop could not be opened.", error?.message ?? error));
  };
  // The shop row: All shops, then each shop by name. The open shop shows here; another one is opened, as its row does.
  const shopRow = showShopRow(shopsInfo) && (
    <ShopDropdown
      labelledBy="my-money-title"
      value={view === "all" ? "all" : shopsInfo.openId}
      options={[{ value: "all", label: t("money.allShops") }, ...shopsInfo.shops
        .map((shop) => ({ value: shop.id, label: shop.id === shopsInfo.openId ? openName : shopLabel(shop.name, shop.parked) }))
        .sort((a, b) => a.label.localeCompare(b.label))]}
      onChoose={(value) => (value === "all" ? setView("all") : chooseShopRow({ id: value, open: value === shopsInfo.openId }))}
      className={wide ? "w-[320px] shrink-0" : layout.wide ? "w-full max-w-[320px]" : "w-full"}
    />
  );
  const titleRow = (
    <ScreenHeader
      title={t("money.title")}
      titleProps={{ id: shopsInfo.combine ? "my-money-title" : undefined }}
      onBack={layout.wide ? onBack : undefined}
      wide={layout.wide}
      rightWidth={ready && allShops ? (wide ? EXPORT_WIDTH_PX + 12 : 48 + 8) + 48 : undefined}
      right={<>
        {/* rules_global.export_standard, DAILY SUMMARY BUILD DECISIONS 4: under All shops the file has every shop of the
            total; the open shop's own file is on What sells. Beside the eye: Excel and CSV on wide (wide_v2 F), the one
            download button below 1024px (rules_global.phone_download). */}
        {ready && allShops && <ExportButtons screen="allShops" period={periodObject} combined={shopsInfo} wide={wide} className={wide ? "mr-3" : "mr-2"} />}
        <HideAmountsButton hidden={hidden} onToggle={toggleHidden} disabled={!ready} className={`border-transparent ${SECONDARY_TINT}`} />
      </>}
    />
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
    // Wide layout (D7, wide_v2 F): the title bar across the page and the period, shop and Other dates controls on a
    // row under it; Money left across; the money, profit and balance cards in two columns; the chart across; the
    // two breakdowns in two columns. Same content and order of reading as the phone.
    <PosPage wide={layout.wide} rail={layout.mode === "rail"} style={layout.wide ? undefined : { paddingTop: 10 }} className={`${w("grid min-h-0 grid-cols-2 content-start items-stretch gap-5", "flex flex-col gap-2.5")} ${layout.wide ? "tabular-nums" : ""}`}>
      <div data-wide-header="" className={`flex min-w-0 flex-col ${w("col-span-2 gap-4", "gap-2.5")}`}>
      {titleRow}
      {/* rules_global.money_controls: the period row, then the shop row, then Other dates. */}
      <PeriodChoice period={periodChoice} onOtherDates={() => setSheetOpen(true)} shopRow={shopRow} inRow={wide} />
      </div>
      {sheetOpen && <OtherDatesSheet wide={wide} onChoose={chooseRange} onClose={() => setSheetOpen(false)} />}

      {!ready ? (
        <PosCard className={w("col-span-2")}><p className="text-[17px] font-body">{t("money.loading")}</p></PosCard>
      ) : null}
      {ready && (() => {
          // V2-5b: every card is built once here. Wide keeps today's order (hero, cards in a row, profit,
          // balances); the phone puts the same cards under four headings (MoneySection).
          {/* (1) The soft hero; on wide it is the full row 1 (one shop and All shops, blended_profit build
              decision 1: the profit block comes under the money cards). */}
          const heroEl = (<section data-block="money-left" className={`amount-fit-container ${wide ? WIDE_HERO_CARD : `${SOFT_HERO} px-4 py-3`} ${w("order-1 col-span-2 flex flex-col justify-start gap-2 p-6", "amount-fit-hero")}`}>
            <CardTitle as="p" tone={wide ? undefined : SOFT_HERO_LABEL}>{isButtonPeriod ? t("money.moneyLeft", { period: periodWords }) : t("money.moneyLeftRange", { dates: rangeDates })}</CardTitle>
            <p className={wide ? "whitespace-nowrap text-[56px] font-amount-big leading-tight" : "amount-fit font-amount-big leading-tight"} style={hidden ? undefined : { fontSize: (wide ? wideHeroSize : phoneHeroSize)(summary.moneyLeft) }}><Amount hidden={hidden} pesewas={summary.moneyLeft} /></p>
            <p className={`text-helper leading-snug ${wide ? "text-[#0F172A]" : SOFT_HERO_LABEL}`}>{t("money.moneyInMinusSpent")}</p>
          </section>);

          // Combined money parts 3 and 5: the one note under the total, then a row per shop.
          const shopRowsEl = allShops && (
            <div data-all-shops-rows="" className={`flex min-w-0 flex-col gap-2 ${w("order-2 col-span-2")}`}>
              <p data-all-shops-note="" className="px-1 text-[17px] font-body leading-snug text-[#0F172A]">{t("money.allShopsNote")}</p>
              <ShopRows key={`rows|${periodObject.from}|${periodObject.to}`} rows={shownCombined.rows} refresh={refreshing} hidden={hidden} wide={wide} now={now} onChoose={chooseShopRow} />
            </div>
          );

          const uncountedEl = (uncounted?.sales > 0 || uncounted?.other > 0) && (
            <div className={`flex flex-col gap-0.5 px-1 ${w("order-3 col-span-2")}`}>
              {uncounted.sales > 0 && <p className="text-helper text-slate-700">{uncounted.sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncounted.sales })}</p>}
              {uncounted.other > 0 && <p className="text-helper text-slate-700">{uncounted.other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncounted.other })}</p>}
            </div>
          );

          // (2) Money in: Cash + MoMo = Money in. Under a thicker line, Debts paid (already inside Cash
          // and MoMo, never added again) and On credit (= Given on credit on 24, not money received);
          // each row only when above zero.
          const moneyInCard = (
            <section data-card="money-in" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              <TitleAndTotal wide={wide} hidden={hidden} amountPesewas={summary.moneyIn}>{t("money.moneyIn")}</TitleAndTotal>
              <Rows>
                <Row data-row="cash-in" label={t("money.cash")} hidden={hidden} amountPesewas={summary.cashIn} />
                <Row data-row="momo-in" label={t("money.momo")} hidden={hidden} amountPesewas={summary.momoIn} />
              </Rows>
              {(summary.collectedIn > 0 || summary.givenOnCredit > 0 || summary.corrected > 0) && (
                <div data-line="money-in-extras" className="row-stripes mt-1 flex flex-col border-t-[3px] border-edge-mid pt-1.5">
                  {summary.collectedIn > 0 && <Row data-row="debts-paid" tone="text-status-green-900" label={t("money.debtsPaid")} hidden={hidden} amountPesewas={summary.collectedIn} />}
                  {summary.givenOnCredit > 0 && <Row data-row="on-credit" tone="text-[#475569]" label={t("money.onCredit")} hidden={hidden} amountPesewas={summary.givenOnCredit} />}
                  {/* money_rules.corrected: debts lowered by a correction in the period; not money, never in the total. */}
                  {summary.corrected > 0 && <Row data-row="corrected" tone="text-[#475569]" label={t("money.corrected")} hidden={hidden} amountPesewas={summary.corrected} />}
                </div>
              )}
            </section>);

          // (3) Money spent: Paid in cash + Paid by MoMo + Method not recorded = Money spent.
          const moneySpentCard = (
            <section data-card="money-spent" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              <TitleAndTotal wide={wide} hidden={hidden} amountPesewas={summary.moneySpent}>{t("money.moneySpent")}</TitleAndTotal>
              <Rows>
                <Row data-row="cash-spent" label={t("money.paidInCash")} hidden={hidden} amountPesewas={summary.spentCash} />
                <Row data-row="momo-spent" label={t("money.paidByMomo")} hidden={hidden} amountPesewas={summary.spentMomo} />
                {summary.spentUnrecorded > 0 && <Row data-row="unrecorded-spent" label={t("money.methodNotRecorded")} hidden={hidden} amountPesewas={summary.spentUnrecorded} />}
              </Rows>
            </section>);

          // (4) Where your money should be, this period only.
          const shouldCard = (
            <section data-card="should-have-left" className={`flex flex-col ${w("gap-2", "gap-1")} ${card}`}>
              {/* The total (Cash + MoMo) is on its own line under the heading, on the phone and on wide. */}
              <TitleAndTotal wide={wide} stacked hidden={hidden} amountPesewas={shouldBeTotal}>{t("money.shouldHaveLeft")}</TitleAndTotal>
              <Rows>
                <Row data-row="cash-left" label={t("money.cash")} hidden={hidden} amountPesewas={summary.cashShouldHave} />
                <Row data-row="momo-left" label={t("money.momo")} hidden={hidden} amountPesewas={summary.momoShouldHave} />
                {summary.spentUnrecorded > 0 && <Row data-row="unrecorded-left" minus label={t("money.methodNotRecorded")} hidden={hidden} amountPesewas={summary.spentUnrecorded} />}
              </Rows>
              <p className="text-helper leading-snug text-slate-700">{t("money.shouldHaveLeftCaption")}</p>
            </section>);

          // (5) The profit block follows the period: ONE two-card block for one shop and for All shops
          // (rules_global.blended_profit, build decision 1). "Profit from items (counted)" only when at
          // least one line is counted (N of M; an unknown cost never zero), then Estimated profit. On wide
          // its cards stand under each other in the right column (wide_v2 F).
          // One shop: the N of M line opens Profit details. All shops: it is not tappable (Profit details
          // is one shop's).
          const profitEl = profitBlock && (
            <div data-all-shops-profit={allShops ? "" : undefined} data-profit-block="" className={`grid min-w-0 ${w("gap-5", "gap-2.5")}`}>
              {items && (
                <section data-card={allShops ? "profit-items" : "profit"} data-profit-view="items" className={`amount-fit-container flex min-w-0 flex-col ${w("justify-start gap-2", "gap-1")} ${card}`}>
                  <CardTitle as="p">{t("money.profitFromItems")}</CardTitle>
                  <p className={wide ? WIDE_AMOUNT : "amount-fit font-amount-big leading-tight text-[#0F172A]"}><ProfitAmount hidden={hidden} pesewas={items.profitPesewas} /></p>
                  {allShops ? (
                    <p data-profit-counts="" className="text-[17px] font-name leading-snug text-[#0F172A]">{countsText}</p>
                  ) : (
                    // Wiring 33 PROFIT DETAILS: the line opens the sheet (also when every line is counted).
                    <ProfitCountsRow onOpen={() => setDetailsOpen(true)}>{countsText}</ProfitCountsRow>
                  )}
                  {items.countedLines < items.totalLines && (
                    <>
                      <p className="text-helper font-body leading-snug text-[#475569]">{t("money.profitGuess")}</p>
                      {/* Wiring 33 PROFIT COST BUTTON: one shop only, while a current item in the period has no cost. */}
                      {!allShops && report.profitDetails?.canAddCosts && <PosSecondaryButton type="button" data-add-costs="" onClick={() => onNavigate("MyItems")} className={`mt-1 ${w("w-full max-w-[240px]", "w-full")}`}>{t("money.addCosts")}</PosSecondaryButton>}
                    </>
                  )}
                </section>
              )}
              <section data-card={allShops ? "profit-estimated" : "profit"} data-profit-view="estimated" data-profit-method={estimated.method} className={`amount-fit-container flex min-w-0 flex-col ${w("justify-start gap-2", "gap-0.5")} ${card}`}>
                <CardTitle as="p">{t("money.estimatedProfit")}</CardTitle>
                <p className={wide ? WIDE_AMOUNT : "amount-fit font-amount-big leading-tight text-[#0F172A]"}><ProfitAmount hidden={hidden} pesewas={estimated.amount} /></p>
                {/* Build decision 3: the sum line only under the cash-based figure (it would be wrong under a blended one). */}
                {estimated.method === "cash" && (
                  <p className={`break-words ${note("text-[17px] leading-snug")} text-slate-800`}>{summary.corrected > 0
                    ? amountText("money.profitSumCorrected", { sales: summary.sales, stock: summary.stockBought, other: summary.otherCosts, corrected: summary.corrected }, hidden)
                    : amountText("money.profitSum", { sales: summary.sales, stock: summary.stockBought, other: summary.otherCosts }, hidden)}</p>
                )}
                {/* The four-week average (one shop, This week) is a cash-based figure: only beside one. */}
                {!allShops && estimated.method === "cash" && report.averageProfitPesewas !== null && period === "week" && (
                  <p className={`${note("text-[17px] leading-snug")} text-slate-800`}>{amountText("money.averageFourWeeks", { amount: report.averageProfitPesewas }, hidden)}</p>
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
          // Where the money went and Sales by seller belong to one shop.
          const tilesEl = !allShops && (
          <div data-tiles="" className={`grid min-w-0 ${w("grid-cols-1 gap-5", "grid-cols-2 gap-2")}`}>
            {[
              ["PeopleWhoOweYou", "money.owedToYou", report.debtPesewas, "money.seeWho"],
              ["YouOweSuppliers", "money.supplierBalances", report.supplierBalancePesewas, "money.seeList"]
            ].map(([route, label, pesewas, link]) => wide ? (
              // Wide (D7, wide_v2 F): a white card with the label, then the amount and a 160px outlined button beside it (under it when they do not fit); the whole card opens the screen too.
              <div key={route} data-link-card={route} onClick={() => onNavigate(route)} className="amount-fit-container flex min-w-0 cursor-pointer flex-col gap-3 rounded-[18px] border border-edge bg-white p-[25px] text-slate-950">
                <CardTitle as="span">{t(label)}</CardTitle>
                <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
                <span className={`block ${WIDE_AMOUNT}`}><Amount hidden={hidden} pesewas={pesewas} /></span>
                <button type="button" aria-label={`${t(link)}: ${t(label)}`} onClick={(event) => { event.stopPropagation(); onNavigate(route); }} className={`h-[52px] w-40 shrink-0 rounded-[14px] ${SECONDARY_TINT} text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>{t(link)}</button>
                </span>
              </div>
            ) : (
              // Wiring 33 BACK FROM OWED AND SUPPLIERS: on the phone, Back from 32 or 46 returns here (routes.js
              // VIA_SIDEBAR). The rail also draws these tiles and is wide, so it is unchanged.
              <button key={route} type="button" onClick={() => (layout.wide ? onNavigate(route) : onNavigate(route, { [VIA_SIDEBAR]: true }))} className={`amount-fit-container flex min-w-0 flex-col rounded-[16px] border-2 border-transparent ${SECONDARY_TINT} text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring px-2.5 py-2 sm:px-3`}>
                {/* The amount sits at the bottom, so the two amounts line up when one title takes two lines. */}
                <span className="flex min-w-0 flex-1 flex-col">
                  <CardTitle as="span" className="block">{t(label)}</CardTitle>
                  <span className="amount-fit mt-auto block font-amount leading-tight text-[#0F172A]"><Amount hidden={hidden} pesewas={pesewas} /></span>
                  <span className="block text-[17px] font-button text-primary sm:text-[17px]">{t(link)}</span>
                </span>
              </button>
            ))}
          </div>);

          // (7) MY MONEY 2: after the existing cards, Sold each day first. Wide: Sold each day full width
          // in its own row; then one row of two equal white cards (Where the money went and Sales by
          // seller); Where the money went alone is one card at most 640px. Not part of the four sections.
          // V2-5b: on the phone each of the three sits in its section (Where the money went in Money, Sold
          // each day and Sales by seller in Sales); the same conditions as before.
          // sweep_30b point 52: the phone has no Sold each day for a period of one day (nothing to compare).
          const showsDays = (daily) => wide || daily?.days?.length !== 1;
          const soldEl = !allShops && showsDays(report.dailySales) && <SoldEachDay key={`${periodObject.from}|${periodObject.to}`} daily={report.dailySales} hidden={hidden} wide={wide} className={w("order-6 col-span-2")} />;
          const wentEl = !allShops && <WhereMoneyWent key={`went|${periodObject.from}|${periodObject.to}`} spending={report.spending} hidden={hidden} wide={wide} className={w(showSellers ? "" : "w-full max-w-[640px]")} />;
          const sellersEl = !allShops && showSellers && <SalesBySeller key={`sellers|${periodObject.from}|${periodObject.to}`} breakdown={sellers} hidden={hidden} wide={wide} />;
          const moreEl = !allShops && (<>
          {soldEl}
          <div data-my-money-2="" className={`min-w-0 ${w(`order-7 col-span-2 gap-6 ${showSellers ? "grid grid-cols-2 items-stretch" : "flex"}`, "flex flex-col gap-2.5")}`}>
            {wentEl}
            {sellersEl}
          </div>
          </>);

          // rules_global.all_shops_charts: in All shops, after the profit cards, Sold each day summed over the
          // included shops, then Sales by shop (wide: one card at most 640px, as Where the money went alone).
          // Both come from the read that feeds the hero. No shop included: neither is drawn.
          const allShopsChartsEl = allShops && (<>
          {shownCombined.dailySales && showsDays(shownCombined.dailySales) && <SoldEachDay key={`all|${periodObject.from}|${periodObject.to}`} daily={shownCombined.dailySales} hidden={hidden} wide={wide} className={w("order-6 col-span-2")} />}
          {shownCombined.salesByShop && <SalesByShop key={`shops|${periodObject.from}|${periodObject.to}`} breakdown={shownCombined.salesByShop} hidden={hidden} wide={wide} className={w("order-7 col-span-2 w-full max-w-[640px]")} />}
          </>);

          // Wide (wide_v2 F and K): the cards in two columns, the left one first, no headings; a card is wide enough
          // for its title on one line. Where your money should be ends the left column when the right one has both
          // the profit and the balances; with only one of them it starts the right column, so the two end closer.
          const shouldLeft = Boolean(profitEl && tilesEl);
          if (wide) {
            return (
              <>
                {heroEl}{shopRowsEl}{uncountedEl}
                <div data-money-columns="" className="order-4 col-span-2 grid min-w-0 grid-cols-2 items-start gap-5">
                  <div data-method-cards="" className="flex min-w-0 flex-col gap-5">{moneyInCard}{moneySpentCard}{shouldLeft && shouldCard}</div>
                  <div className="flex min-w-0 flex-col gap-5">{!shouldLeft && shouldCard}{profitEl}{tilesEl}</div>
                </div>
                {detailsSheet}{moreEl}{allShopsChartsEl}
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
              {allShopsChartsEl}
              {detailsSheet}
            </>
          );
      })()}
      {/* rules_global.analysis_screens point 1: the last row of the page. Its screens are of the open shop,
          so it is not under All shops. */}
      {ready && !allShops && <MoreDetailsRow onOpen={() => onNavigate("MoreDetails")} className={`${layout.wide ? "max-w-[420px]" : ""} ${w("order-8 col-span-2")}`} />}    </PosPage>
  );
}
