// rules_global.combined_money (33, All shops): the money of the owner's shops on this phone added up,
// and one row per shop. Every amount is integer pesewas. Each shop's figures come from the same
// functions as its own My money (summarizeMyMoneyChecked, getItemProfit with the Corrected rule) on the
// transactions of the SAME period object, so the sum equals the sum of the shops' own figures.
// Only shops with a database here, not parked and in the open shop's currency are in the total.
import { appDb } from "../db/appDb.js";
import { currentShopDatabase } from "../db/db.js";
import { HIDE_AMOUNTS_PREFERENCE } from "../db/preferences.js";
import { shopAccount } from "../db/shopAccounts.js";
import { readShopMoney } from "../db/shopMoneyReader.js";
import { getShopState } from "../db/shopState.js";
import { isParked, listShops } from "../db/shops.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { getItemProfit } from "../lib/itemProfit.js";
import { estimatedProfitOf, noProfitYet } from "../lib/blendedProfit.js";
import { isSaleRecord } from "../lib/money.js";
import { getAuthState, loadSessionShops } from "../sync/auth.js";
import { ownerShopsFrom } from "../sync/ownerShops.js";
import { can, isOwnerSession, isViewer } from "../sync/role.js";
import { biggestFirst, salesBySeller, tieToFigure } from "./myMoneyBreakdowns.js";
import { dailySalesBreakdown, readStockBefore, SHOW_PROFIT_PREFERENCE, summarizeMyMoneyChecked, withCorrections } from "./myMoneyReport.js";

// Who sees All shops (part 1, WHO): the switcher's rule, an owner with manage_shops and 2 or more of
// their shops on this phone. Reads only this phone's list of shops (no shop database), so an owner with
// one shop has nothing extra read. sessionShops: the signed-in owner's server list ({ id, name }).
export const NO_COMBINED = Object.freeze({ combine: false, shops: [], listedIds: [], sessionShops: [], openId: null });

// rules_global.money_controls: the shop row is drawn only with two or more shops in the list above.
export const showShopRow = (info) => Boolean(info?.combine) && info.shops.length >= 2;

export async function loadCombinedShops({ currentId = getShopState().shopId, accountOf = shopAccount, auth = getAuthState(), mayManage = () => can("view_all_shops"), readSessionShops = loadSessionShops } = {}) {
  const rows = await listShops();
  // The owner who may only look (rules_global.view_only_owner): the shops of his session, one that is not whole on this
  // phone yet as a row without figures.
  if (isViewer()) {
    const { shops } = await (await import("../sync/viewerShops.js")).loadViewerShops();
    const here = shops.filter(({ id, whole }) => whole || (id === currentId && rows.some((row) => row.id === id)));
    if (here.length < 2 || !mayManage()) return NO_COMBINED;
    return { combine: true, openId: currentId, shops: here.map(({ id, name }) => ({ id, name, parked: false })), listedIds: here.map(({ id }) => id), sessionShops: shops };
  }
  const session = isOwnerSession(auth) && auth.userId ? auth : null;
  const { owner, shops } = ownerShopsFrom(rows, { currentId, accountOf, ownerSession: session ? { userId: session.userId } : null });
  if (!owner || shops.length < 2 || !mayManage()) return NO_COMBINED;
  // The server's list is the owner's only when the signed-in owner is the one these shops belong to.
  const me = accountOf(currentId)?.userId ?? session?.userId;
  const sessionShops = session && session.userId === me ? await readSessionShops().catch(() => []) : [];
  return {
    combine: true,
    openId: currentId,
    shops: shops.map((row) => ({ id: row.id, name: row.name ?? "", parked: isParked(row) })),
    listedIds: rows.map((row) => row.id),
    sessionShops
  };
}

// Part 5 FRESHNESS: what a row's small line says. refresh: this screen's refresh of the shop
// ("updating" or "failed"), else undefined. "Updated" means from the server, never "complete".
export function freshnessOf(sync, refresh) {
  if (refresh === "updating") return { key: "updating" };
  if (refresh === "failed") return { key: "failed" };
  if (!Number.isFinite(sync?.lastPullAt)) return { key: "never" };
  return { key: sync.pullPending ? "partly" : "updated", at: sync.lastPullAt };
}

// {time}: the app's time (HH:mm) for today, else its date and time (16/11/2026 09:30, as on Not sent).
export function freshTime(at, now = new Date()) {
  return formatDate(at) === formatDate(now) ? formatTime(at) : `${formatDate(at)} ${formatTime(at)}`;
}

// Why a shop is not in the total (its row shows no amount).
export const NOT_IN_TOTAL = Object.freeze({ notOnPhone: "notOnPhone", parked: "parked", currency: "currency", failed: "failed" });

// The summary fields that are added up (every one an integer pesewa figure of summarizeMyMoneyChecked).
export const SUMMED_FIELDS = Object.freeze([
  "moneyIn", "cashIn", "momoIn", "collectedIn", "givenOnCredit", "corrected",
  "returned", "refunds", "refundsCash", "refundsMomo",
  "moneySpent", "spentCash", "spentMomo", "spentUnrecorded", "cashShouldHave", "momoShouldHave",
  "spentStock", "spentOther", "moneyLeft", "sales", "stockBought", "otherCosts", "profit"
]);

// What the sum under a cash-based profit is made of (Sales − stock − other costs).
const PROFIT_SUM_FIELDS = Object.freeze(["sales", "returned", "stockBought", "otherCosts", "corrected"]);

// One shop's figures, as its own My money works them out. period: the screen's period object, for the shop's
// Sold each day (rules_global.all_shops_charts point 2), worked out from the same records; null without one.
// countSales: also how many sales there are, as in the daily summary (src/export/dailySummary.js); only Home of the
// owner who may only look shows it.
// stockBefore: from readWithStockBefore; without it the shop is never one with No profit yet.
export function shopMoneyFigures(transactions, products = [], period = null, countSales = false, stockBefore = undefined) {
  const { summary, countable, skipped } = summarizeMyMoneyChecked(transactions);
  const counted = getItemProfit(countable, products);
  return {
    summary,
    noProfitYet: noProfitYet({ ...summary, countedLines: counted.countedLines, stockBefore }),
    ...(countSales && { salesCount: salesBySeller(countable).reduce((sum, seller) => sum + seller.count, 0) }),
    dailySales: period ? dailySalesBreakdown(countable, period, summary.sales) : null,
    itemProfit: withCorrections(counted, summary.corrected),
    // rules_global.blended_profit: this shop's Estimated profit from ITS OWN S, Sc and Pc.
    estimated: estimatedProfitOf(summary, counted),
    uncounted: {
      sales: skipped.filter((record) => isSaleRecord(record)).length,
      other: skipped.filter((record) => !isSaleRecord(record)).length
    }
  };
}

// null for a shop in the total. entry: one of readShopEntries.
export function reasonFor(entry, openCurrency) {
  if (entry.parked) return NOT_IN_TOTAL.parked;
  if (entry.failed) return NOT_IN_TOTAL.failed;
  if (!entry.read?.found) return NOT_IN_TOTAL.notOnPhone;
  if (!openCurrency || entry.read.currency !== openCurrency) return NOT_IN_TOTAL.currency;
  return null;
}

function addSafely(total, value) {
  const next = total + value;
  if (!Number.isSafeInteger(next)) throw new RangeError("An All shops total exceeds the safe integer range.");
  return next;
}

/**
 * Pure. entries: [{ id, name, open, parked, failed, read }] where `read` is readShopMoney's answer (or
 * null: parked, or a session shop not on this phone). openCurrency: the open shop's currency. period: the one
 * period object of the screen, the same for every shop.
 * Returns { rows, summary, dailySales, salesByShop, itemProfit, estimatedProfit, estimated, profitSummary, noProfitYet,
 * uncounted, includedCount }. PROFIT (itemProfit's amount, estimated and profitSummary) leaves out a shop with No profit
 * yet (rules_global.view_only_owner, 31 Dec 2026); the money figures and the count of sales lines have every shop.
 * itemProfit is null when no line is counted in any included shop (the card is never shown as 0.00 then).
 * dailySales is the included shops' days added up, null without a period or with no shop included.
 * salesByShop: the Sales of each included shop, biggest first, and their Total; null with no shop included.
 */
export function combineShopMoney(entries, { openCurrency, period = null, countSales = false }) {
  const salesOfDay = new Map();
  const summary = Object.fromEntries(SUMMED_FIELDS.map((field) => [field, 0]));
  const lines = { profitPesewas: 0, countedLines: 0, totalLines: 0 };
  const uncounted = { sales: 0, other: 0 };
  // Estimated profit: the sum of each shop's own figure (blended or cash-based per shop), never an average
  // margin across shops; a shop with No profit yet has none (its cash-based figure would be its sales, as
  // profit). "cash" only while every figure in the sum is cash-based (the sum line under the card is right
  // only then).
  const estimated = { amount: 0, method: "cash" };
  const profitSummary = Object.fromEntries(PROFIT_SUM_FIELDS.map((field) => [field, 0]));
  // No profit yet: only when it is so for every shop in the sum.
  let noProfit = true;
  let includedCount = 0;
  const rows = entries.map((entry) => {
    const reason = reasonFor(entry, openCurrency);
    const row = {
      id: entry.id,
      name: entry.name || entry.read?.name || "",
      open: entry.open === true,
      reason,
      sync: entry.read?.found ? entry.read.sync : null,
      moneyLeft: null
    };
    if (reason) return row;
    const figures = shopMoneyFigures(entry.read.transactions, entry.read.products, period, countSales, entry.read.stockBefore);
    for (const field of SUMMED_FIELDS) summary[field] = addSafely(summary[field], figures.summary[field]);
    for (const { day, pesewas } of figures.dailySales?.days ?? []) salesOfDay.set(day, addSafely(salesOfDay.get(day) ?? 0, pesewas));
    if (!figures.noProfitYet) {
      noProfit = false;
      estimated.amount = addSafely(estimated.amount, figures.estimated.amount);
      if (figures.estimated.method !== "cash") estimated.method = "blended";
      lines.profitPesewas = addSafely(lines.profitPesewas, figures.itemProfit.profitPesewas);
      for (const field of PROFIT_SUM_FIELDS) profitSummary[field] = addSafely(profitSummary[field], figures.summary[field]);
    }
    lines.countedLines += figures.itemProfit.countedLines;
    lines.totalLines += figures.itemProfit.totalLines;
    uncounted.sales += figures.uncounted.sales;
    uncounted.other += figures.uncounted.other;
    includedCount += 1;
    return { ...row, moneyLeft: figures.summary.moneyLeft, figures };
  });
  const days = [...salesOfDay].map(([day, pesewas]) => ({ day, pesewas }));
  const shopSales = biggestFirst(rows.filter((row) => !row.reason).map(({ id, name, figures }) => ({ id, name, pesewas: figures.summary.sales })));
  return {
    rows,
    summary,
    dailySales: days.length > 0 ? { days, ...tieToFigure(days, summary.sales, "All shops Sold each day") } : null,
    salesByShop: shopSales.length > 0 ? { rows: shopSales, ...tieToFigure(shopSales, summary.sales, "Sales by shop") } : null,
    itemProfit: lines.countedLines >= 1 ? lines : null,
    estimatedProfit: estimated.amount,
    estimated,
    profitSummary,
    noProfitYet: includedCount > 0 && noProfit,
    uncounted,
    includedCount
  };
}

// readShopMoney with what No profit yet needs, for the screens that show an Estimated profit (the files: exportScreen.js).
export const readWithStockBefore = (shopId, range, options) => readShopMoney(shopId, range, {
  ...options,
  more: { read: (database, { transactions, products }) => readStockBefore(range.start, getItemProfit(transactions, products), database) }
});

/**
 * Reads every owner shop once, one after the other (outside any live query). shops: the owner's rows on
 * this phone ({ id, name, parked }), the open one included; listedIds: every shop id in this phone's
 * list; sessionShops: the signed-in owner's server list ([{ id, name }]): an id not listed here is a
 * row "Not on this phone". period: the one period object of the screen.
 * Returns { entries, openRead, openCurrency }: the entries of combineShopMoney, and the open shop's own read.
 */
export async function readShopEntries({
  period,
  shops,
  openId,
  listedIds = shops.map((shop) => shop.id),
  sessionShops = [],
  openDatabase = currentShopDatabase(),
  read = readShopMoney
}) {
  const range = { start: period.start, end: period.end };
  const entries = [];
  for (const shop of shops) {
    const open = shop.id === openId;
    if (shop.parked) {
      entries.push({ id: shop.id, name: shop.name, open, parked: true, read: null });
      continue;
    }
    try {
      entries.push({ id: shop.id, name: shop.name, open, read: await read(shop.id, range, open ? { database: openDatabase } : {}) });
    } catch (error) {
      // One shop that cannot be read never stops the screen: it is left out of the total.
      console.warn(`The money of shop ${shop.id} could not be read.`, error?.message ?? error);
      entries.push({ id: shop.id, name: shop.name, open, failed: true, read: null });
    }
  }
  const listed = new Set(listedIds);
  for (const shop of sessionShops) {
    if (typeof shop?.id === "string" && !listed.has(shop.id)) entries.push({ id: shop.id, name: typeof shop.name === "string" ? shop.name : "", read: null });
  }
  const openRead = entries.find((entry) => entry.open)?.read;
  return { entries, openRead, openCurrency: openRead?.found ? openRead.currency : null };
}

// Both profit figures of All shops follow the open shop's Settings switch, as on its own page. The switch does not hide
// the profit from the owner who may only look (rules_global.view_only_owner point 6): view_profit alone decides for him.
export const showsProfit = (openRead) => isViewer() || openRead?.record?.[SHOW_PROFIT_PREFERENCE] !== false;

// The shops of readShopEntries (same argument) added up, with what the screen needs to show them.
// failedIds: shops whose refresh failed (their figures are kept; only the line changes).
export async function loadCombinedMoney({ period, ...shops }) {
  const { entries, openRead, openCurrency } = await readShopEntries({ period, read: readWithStockBefore, ...shops });
  const hideSetting = await appDb.settings.get(HIDE_AMOUNTS_PREFERENCE);
  return {
    period,
    ...combineShopMoney(entries, { openCurrency, period }),
    // rules_global.hide_amounts: read with the figures, so nothing shows before it is known.
    hideAmounts: hideSetting?.value === true,
    showProfit: showsProfit(openRead)
  };
}
