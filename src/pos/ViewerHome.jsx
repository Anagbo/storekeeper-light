import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight, History, Package, ShoppingCart, TrendingUp } from "lucide-react";
import { appDb } from "../db/appDb.js";
import { db } from "../db/db.js";
import { HIDE_AMOUNTS_PREFERENCE, saveHideAmounts } from "../db/preferences.js";
import { SYNC_STATE_KEY } from "../sync/push.js";
import { useCan } from "../sync/role.js";
import { runViewerShops } from "../sync/viewerShops.js";
import { Amount, amountText, HideAmountsButton } from "./HiddenAmount.jsx";
import { LimitedList } from "./LimitedList.jsx";
import { MY_MONEY_PERIODS, PeriodChoice } from "./MyMoneyDates.jsx";
import { buildMyMoneyPeriod } from "./myMoneyPeriod.js";
import { rowLine, ShopDropdown, shopLabel, useSetTopName } from "./MyMoneyShops.jsx";
import { PosCard, PosPage } from "./PosComponents.jsx";
import { POS_ROUTES } from "./routes.js";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { openShopOn, shopOptions, useViewerShops } from "./ShopChoice.jsx";
import { SECONDARY_TINT } from "./softTile.js";
import { readStockValues, readViewerShops, viewerHomeFigures, withStockValues } from "./viewerHomeFigures.js";
import { posText as t } from "./viewerTexts.js";

// Home of the owner who may only look (rules_global.view_only_owner point 6; pictures owner-1-home): sales, profit and
// stock of all his shops or of one, then a row for each shop. Nothing on it changes a record.

// Undone and changed comes in its own run; until then its row would lead nowhere.
const SHOWS_CHANGES = false;

const PERIOD_KEY = "viewerHomePeriod";
const isPeriod = (kind) => MY_MONEY_PERIODS.some(([value]) => value === kind);

// All shops, or the open one. Kept while the app runs: choosing another shop starts the screens again (shopSwitch.js).
let homeView = "all";

const CARD = "min-w-0 rounded-[20px] border";
const WHITE = `${CARD} border-edge bg-white text-[#0F172A]`;
const RING = "focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-ring";

// A loss has a real minus sign, as on My money.
function Pesewas({ value, hidden }) {
  return value < 0 && !hidden ? <>{"−"}<Amount pesewas={-value} hidden={false} /></> : <Amount pesewas={value} hidden={hidden} />;
}

const salesWords = (n) => (n === 1 ? t("money.salesCountOne") : t("money.salesCount", { n }));
const itemsWords = (count) => (count === 1 ? t("items.countOne") : t("items.countMany", { count }));
// The title of the profit card, its column and its line in a shop's row.
const profitWords = (kinds) => t(kinds.profit === "counted" ? "viewerHome.profitFromItems" : "money.estimatedProfit");
const lowAndNone =({ low, none }) => (low || none ? t("viewerHome.lowAndNone", { low, none }) : "");

// The stock of a card or a row: the amount, or how many items. The amount is read after the other figures.
function StockFigure({ kind, stock, hidden }) {
  if (kind === "number") return itemsWords(stock.items);
  return stock.value === undefined ? t("viewerHome.loading") : <Amount pesewas={stock.value} hidden={hidden} />;
}

// One figure: phone, the word at the left and the amount at the right (under it when they do not fit on one line);
// wide, under each other. children: the line under them.
function FigureCard({ name, icon: Icon, label, figure, solid = false, wide, children }) {
  return (
    <section data-viewer-card={name} className={`${solid ? `${CARD} border-transparent bg-primary text-on-primary` : WHITE} flex flex-col ${wide ? "gap-1.5 p-5" : "gap-1.5 px-4 py-3.5"}`}>
      <div className={`amount-fit-container flex ${wide ? "flex-col gap-1.5" : "flex-wrap items-center justify-between gap-x-3 gap-y-0.5"}`}>
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon size={24} strokeWidth={2} aria-hidden="true" className={`shrink-0 ${solid ? "" : "text-primary"}`} />
          <CardTitle as="h2" tight tone={solid ? "text-on-primary" : undefined}>{label}</CardTitle>
        </span>
        <strong data-viewer-figure="" className="ml-auto whitespace-nowrap font-amount-big leading-tight tabular-nums" style={wide ? { fontSize: "clamp(1.0625rem, 12cqi, 2.25rem)", marginLeft: 0 } : { fontSize: "clamp(1.0625rem, 8.4cqi, 1.75rem)" }}>{figure}</strong>
      </div>
      {children}
    </section>
  );
}

const CardLine = ({ solid = false, ...props }) => <p {...props} className={`text-[17px] font-body leading-snug ${solid ? "" : "text-[#475569]"}`} />;

function Cards({ figures, wide, hidden }) {
  const { kinds, lines, estimated, summary, stock } = figures;
  // The words of My money under each of its two profits.
  const counts = lines && (lines.countedLines < lines.totalLines
    ? t("money.profitCounts", { counted: lines.countedLines, total: lines.totalLines })
    : lines.totalLines === 1 ? t("money.profitCountsOne") : t("money.profitCountsAll", { total: lines.totalLines }));
  const parts = { sales: summary.sales, stock: summary.stockBought, other: summary.otherCosts };
  return (
    <div data-viewer-cards="" className={`grid min-w-0 ${wide ? `gap-4 ${kinds.profit ? "grid-cols-3" : "grid-cols-2"}` : "gap-2.5"}`}>
      <FigureCard name="sales" icon={ShoppingCart} label={t("money.sectionSales")} solid wide={wide} figure={<Pesewas value={figures.sales} hidden={hidden} />}>
        <CardLine solid>{salesWords(figures.salesCount)}</CardLine>
      </FigureCard>
      {kinds.profit && (
        <FigureCard name="profit" icon={TrendingUp} label={profitWords(kinds)} wide={wide} figure={<Pesewas value={figures.profit} hidden={hidden} />}>
          {kinds.profit === "counted" && <CardLine>{counts}</CardLine>}
          {kinds.profit === "estimated" && estimated.method === "cash" && (
            <CardLine>{summary.corrected > 0 ? amountText("money.profitSumCorrected", { ...parts, corrected: summary.corrected }, hidden) : amountText("money.profitSum", parts, hidden)}</CardLine>
          )}
        </FigureCard>
      )}
      <FigureCard name="stock" icon={Package} label={t("details.stock")} wide={wide} figure={<StockFigure kind={kinds.stock} stock={stock} hidden={hidden} />}>
        {(stock.low > 0 || stock.none > 0) && (
          <p className="flex min-w-0 flex-wrap gap-1.5 text-[17px] font-name">
            {stock.low > 0 && <span data-stock-tag="low" className="whitespace-nowrap rounded-[10px] bg-status-amber-100 px-2 py-0.5 text-status-amber-950">{stock.low} {t("stock.filterLow")}</span>}
            {stock.none > 0 && <span data-stock-tag="none" className="whitespace-nowrap rounded-[10px] bg-[#E2E8F0] px-2 py-0.5">{stock.none} {t("stock.filterNone")}</span>}
          </p>
        )}
      </FigureCard>
    </div>
  );
}

// The button of a row lies over the whole of it; its words are the shop's name.
const RowButton = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className={`min-h-12 w-full min-w-0 text-left after:absolute after:inset-0 ${RING}`}>{children}</button>
);

function ShopName({ row }) {
  const words = (
    <span className="block min-w-0">
      <span data-shop-name="" className="block text-[17px] font-name leading-snug [overflow-wrap:anywhere]">{row.name}</span>
      <span data-shop-line="" className="block text-helper font-body text-[#475569]">{row.line}</span>
    </span>
  );
  return row.onOpen ? <RowButton onClick={row.onOpen}>{words}</RowButton> : <div className="flex min-h-12 items-center">{words}</div>;
}

// Phone: the shops in one card, a line for each figure, so that an amount of seven figures has room at 340px.
function ShopList({ rows, kinds, hidden }) {
  const figureLine = (label, figure) => (
    <span className="flex min-w-0 items-baseline justify-between gap-3 text-[17px]">
      <span className="min-w-0 font-body text-[#475569]">{label}</span>
      <span className="shrink-0 whitespace-nowrap font-amount tabular-nums">{figure}</span>
    </span>
  );
  return (
    <ul data-viewer-shops="" className={`${WHITE} flex flex-col divide-y divide-edge overflow-hidden`}>
      {rows.map((row) => (
        <li key={row.id} data-shop-row={row.id} tabIndex={-1} className="relative flex min-w-0 flex-col gap-1 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1"><ShopName row={row} /></div>
            {row.onOpen && <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-primary" />}
          </div>
          {row.stock && <>
            {figureLine(salesWords(row.salesCount), <Pesewas value={row.sales} hidden={hidden} />)}
            {kinds.profit && figureLine(profitWords(kinds), <Pesewas value={row.profit} hidden={hidden} />)}
            {figureLine(lowAndNone(row.stock) || t("details.stock"), <StockFigure kind={kinds.stock} stock={row.stock} hidden={hidden} />)}
          </>}
        </li>
      ))}
    </ul>
  );
}

function ShopTable({ rows, kinds, hidden }) {
  const cell = "whitespace-nowrap py-2.5 pl-4 text-right align-middle text-[17px] font-amount tabular-nums";
  const small = "block text-helper font-body text-[#475569]";
  const heads = [t("money.sectionSales"), kinds.profit && profitWords(kinds), t("details.stock")].filter(Boolean);
  // The figures are spread over the row and not pushed together at its right edge; an amount that needs more takes it.
  const [nameWidth, figureWidth] = kinds.profit ? ["32%", "20%"] : ["40%", "26%"];
  return (
    <div className={`${WHITE} overflow-hidden`}>
      <table data-viewer-shops="" className="w-full border-collapse">
        <thead className="bg-light-tile">
          <tr className="text-[17px] text-[#475569]">
            <th scope="col" style={{ width: nameWidth }} className="py-2.5 pl-5 text-left font-name">{t("staff.shop")}</th>
            {heads.map((head) => <th key={head} scope="col" style={{ width: figureWidth }} className="py-2.5 pl-4 text-right font-name leading-snug">{head}</th>)}
            <td className="w-12" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-shop-row={row.id} tabIndex={-1} className="relative border-t border-edge">
              <th scope="row" className="py-2 pl-5 text-left align-middle"><ShopName row={row} /></th>
              {row.stock ? <>
                <td className={cell}><Pesewas value={row.sales} hidden={hidden} /><span className={small}>{salesWords(row.salesCount)}</span></td>
                {kinds.profit && <td className={cell}><Pesewas value={row.profit} hidden={hidden} /></td>}
                <td className={cell}><StockFigure kind={kinds.stock} stock={row.stock} hidden={hidden} /><span className={small}>{lowAndNone(row.stock)}</span></td>
              </> : <td colSpan={heads.length} />}
              <td className="pl-3 pr-4 text-right align-middle">{row.onOpen && <ChevronRight size={22} aria-hidden="true" className="ml-auto text-primary" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CHANGES_WORDS = { day: "viewerHome.changesToday", week: "viewerHome.changesWeek", month: "viewerHome.changesMonth" };

function ChangesRow({ count, period, onOpen }) {
  return (
    <button type="button" data-viewer-changes="" onClick={onOpen} className={`${WHITE} min-h-14 w-full px-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>
      <span className="flex min-w-0 items-center gap-3">
        <History size={24} aria-hidden="true" className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-name">{t("viewerHome.changes")}</span>
          <span className="block text-helper font-body text-[#475569]">{t(CHANGES_WORDS[period], { n: count })}</span>
        </span>
        <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-primary" />
      </span>
    </button>
  );
}

// The figures of the shops shown, read again when a copy has changed (reads, pulledAt). The old ones stay until the new
// ones are here, but never under another period, shop or right.
function useFigures({ info, view, period, reads, pulledAt, seesProfit }) {
  const [found, setFound] = useState(null);
  const [stock, setStock] = useState(null);
  const shops = info && (view === "all" ? info.shops : info.shops.filter(({ id }) => id === info.openId));
  const which = shops && shops.filter(({ whole }) => whole).map(({ id }) => id).join(" ");
  const key = `${which}|${period.start}|${period.end}|${seesProfit}`;
  useEffect(() => {
    // None of them is here yet: loading, not an amount of 0.
    if (!which) return undefined;
    let live = true;
    readViewerShops({ period, shops, openId: info.openId })
      .then((read) => { if (live) setFound({ key, figures: viewerHomeFigures({ ...read, seesProfit }) }); }, (error) => console.warn("The shops could not be read.", error?.message ?? error));
    return () => { live = false; };
  }, [info, key, reads, pulledAt]);
  const figures = found?.key === key ? found.figures : null;
  // The value of the stock is the long read: only when the card shows it, and after the figures are on the screen.
  const wantsValue = figures?.kinds.stock === "amount";
  useEffect(() => {
    if (!wantsValue) return undefined;
    let live = true;
    readStockValues({ shops, openId: info.openId })
      .then((values) => { if (live) setStock({ which, values }); }, (error) => console.warn("The stock could not be read.", error?.message ?? error));
    return () => { live = false; };
  }, [wantsValue, which, reads, pulledAt]);
  return useMemo(() => figures && withStockValues(figures, stock?.which === which ? stock.values : null), [figures, stock, which]);
}

export function ViewerHome({ layout, onTopName }) {
  // The period he chose last on this phone; nothing is read before it is known.
  const [kind, setKind] = useState(null);
  useEffect(() => {
    let live = true;
    appDb.settings.get(PERIOD_KEY).then((kept) => { if (live) setKind((now) => now ?? (isPeriod(kept?.value) ? kept.value : "month")); }, () => { if (live) setKind((now) => now ?? "month"); });
    return () => { live = false; };
  }, []);
  // His shops are brought up to date when Home opens.
  useEffect(() => { runViewerShops().catch(() => {}); }, []);
  const choose = (value) => {
    setKind(value);
    appDb.settings.put({ key: PERIOD_KEY, value }).catch(() => {});
  };
  return <HomeOf layout={layout} kind={kind ?? "month"} ready={kind !== null} choose={choose} onTopName={onTopName} />;
}

function HomeOf({ layout, kind, ready, choose, onTopName }) {
  const { wide } = layout;
  const { info, work, reads } = useViewerShops();
  const [chosenView, setChosenView] = useState(homeView);
  const several = (info?.shops.length ?? 0) > 1;
  const view = several ? chosenView : "shop";
  const showView = (next) => { homeView = next; setChosenView(next); };
  const seesProfit = useCan("view_profit");
  // The open shop is pulled by its own engine; the others tell it through `reads`.
  const pulledAt = useLiveQuery(async () => (await db.syncState.get(SYNC_STATE_KEY))?.lastPullAt ?? 0, [], 0);
  // Today is asked again with every read: the app can stay open overnight.
  const { start, end } = buildMyMoneyPeriod(kind, new Date());
  const period = useMemo(() => buildMyMoneyPeriod(kind, new Date(start)), [kind, start, end]);
  const figures = useFigures({ info: ready ? info : null, view, period, reads, pulledAt, seesProfit });
  // Hidden until the setting is known, as on My money: an amount never flashes.
  const hidden = useLiveQuery(async () => (await appDb.settings.get(HIDE_AMOUNTS_PREFERENCE))?.value === true, [], true);
  useSetTopName(several && view === "all" ? t("money.allShops") : null, onTopName);

  const openShop = (id) => {
    showView("shop");
    if (id !== info.openId) openShopOn(id, POS_ROUTES.Home);
  };
  const options = several ? [{ value: "all", label: t("money.allShops") }, ...shopOptions(info)] : [];
  const dropdown = several && (
    <ShopDropdown options={options} value={view === "all" ? "all" : info.openId} onChoose={(value) => (value === "all" ? showView("all") : openShop(value))} labelledBy="viewer-home-title" className={wide ? "w-60 shrink-0" : "w-full"} />
  );
  // A row for each shop of his list; one that is not whole on this phone is loading (or could not be).
  const counted = new Map(figures?.rows.map((row) => [row.id, row]));
  const rows = several && view === "all" ? info.shops.map(({ id, name, whole }) => {
    const row = whole ? counted.get(id) : null;
    const label = shopLabel(name);
    if (!row) return { id, name: label, line: t(work[id] === "failed" ? "money.couldNotUpdate" : "viewerHome.loading") };
    return { ...row, name: label, line: rowLine(row, work[id]), onOpen: () => openShop(id) };
  }) : [];
  const List = wide ? ShopTable : ShopList;
  const { uncounted } = figures ?? {};

  return (
    <PosPage wide={wide} rail={layout.mode === "rail"} style={wide ? undefined : { paddingTop: 10 }} className={`flex flex-col ${wide ? "gap-4" : "gap-2.5"}`}>
      <ScreenHeader
        title={t("home.title")}
        titleProps={{ id: "viewer-home-title" }}
        wide={wide}
        right={<HideAmountsButton hidden={hidden} onToggle={() => saveHideAmounts(!hidden).catch(() => {})} disabled={!figures} className={`border-transparent ${SECONDARY_TINT}`} />}
      />
      <PeriodChoice period={{ choice: { kind }, isButtonPeriod: true, chooseButton: choose }} shopRow={dropdown} inRow={wide} />
      {!figures ? <PosCard><p role="status" className="text-[17px] font-body">{t("viewerHome.loading")}</p></PosCard> : <>
        <Cards figures={figures} wide={wide} hidden={hidden} />
        {uncounted.sales > 0 && <p className="px-1 text-helper text-slate-700">{uncounted.sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncounted.sales })}</p>}
        {uncounted.other > 0 && <p className="px-1 text-helper text-slate-700">{uncounted.other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncounted.other })}</p>}
        {rows.length > 0 && (
          <section className="min-w-0">
            <SectionHeading>{t("shops.title")}</SectionHeading>
            <LimitedList rows={rows} rowSelector="[data-shop-row]">{(shown) => <List rows={shown} kinds={figures.kinds} hidden={hidden} />}</LimitedList>
          </section>
        )}
        {SHOWS_CHANGES && <ChangesRow count={0} period={kind} onOpen={() => {}} />}
      </>}
    </PosPage>
  );
}
