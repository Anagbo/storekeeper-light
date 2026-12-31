import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { appDb } from "../db/appDb.js";
import { db } from "../db/db.js";
import { HIDE_AMOUNTS_PREFERENCE } from "../db/preferences.js";
import { getAuthState } from "../sync/auth.js";
import { SYNC_STATE_KEY } from "../sync/push.js";
import { useCan } from "../sync/role.js";
import { MY_MONEY_PERIODS, PeriodChoice } from "./MyMoneyDates.jsx";
import { buildMyMoneyPeriod } from "./myMoneyPeriod.js";
import { ShopDropdown, useSetTopName } from "./MyMoneyShops.jsx";
import { openShopOn, shopOptions, useViewerShops } from "./ShopChoice.jsx";
import { newestFirst, readUndoneAndChanged } from "./undoneAndChanged.js";
import { posText as t } from "./viewerTexts.js";

// The period and the shop the owner who may only look has chosen: one choice for his Home and for Undone and changed, with
// the same controls on both (rules_global.view_only_owner points 6 and 7).

const PERIOD_KEY = "viewerHomePeriod";
const isPeriod = (kind) => MY_MONEY_PERIODS.some(([value]) => value === kind);

// All shops, or the open one. Kept while the app runs: choosing another shop starts the screens again (shopSwitch.js).
let homeView = "all";

// route: the page that opens again after another shop was chosen on it. titleId: names the dropdown.
// ready: the kept period is known; nothing is read before it.
export function useViewerChoice({ route, titleId, wide, onTopName }) {
  // The period he chose last on this phone.
  const [kept, setKept] = useState(null);
  useEffect(() => {
    let live = true;
    const start = (value) => { if (live) setKept((now) => now ?? (isPeriod(value) ? value : "month")); };
    appDb.settings.get(PERIOD_KEY).then((row) => start(row?.value), () => start(null));
    return () => { live = false; };
  }, []);
  const kind = kept ?? "month";
  const choose = (value) => {
    setKept(value);
    appDb.settings.put({ key: PERIOD_KEY, value }).catch(() => {});
  };
  // Today is asked again with every read: the app can stay open overnight.
  const { start, end } = buildMyMoneyPeriod(kind, new Date());
  const period = useMemo(() => buildMyMoneyPeriod(kind, new Date(start)), [kind, start, end]);

  const { info, work, reads } = useViewerShops();
  const [chosenView, setChosenView] = useState(homeView);
  const several = (info?.shops.length ?? 0) > 1;
  const view = several ? chosenView : "shop";
  const showView = (next) => { homeView = next; setChosenView(next); };
  const openShop = (id) => {
    showView("shop");
    if (id !== info.openId) openShopOn(id, route);
  };
  useSetTopName(several && view === "all" ? t("money.allShops") : null, onTopName);
  // The open shop is pulled by its own engine; the others tell it through `reads`.
  const pulledAt = useLiveQuery(async () => (await db.syncState.get(SYNC_STATE_KEY))?.lastPullAt ?? 0, [], 0);
  // Hidden until the setting is known, as on My money: an amount never flashes.
  const hidden = useLiveQuery(async () => (await appDb.settings.get(HIDE_AMOUNTS_PREFERENCE))?.value === true, [], true);

  const options = several ? [{ value: "all", label: t("money.allShops") }, ...shopOptions(info)] : [];
  const dropdown = several && (
    <ShopDropdown options={options} value={view === "all" ? "all" : info.openId} onChoose={(value) => (value === "all" ? showView("all") : openShop(value))} labelledBy={titleId} className={wide ? "w-60 shrink-0" : "w-full"} />
  );
  return {
    kind, ready: kept !== null, period, info, work, view, several, openShop, hidden, seesProfit: useCan("view_profit"),
    shops: info && (view === "all" ? info.shops : info.shops.filter(({ id }) => id === info.openId)),
    // Goes up when the records of a shop have changed.
    version: `${reads}|${pulledAt}`,
    controls: <PeriodChoice period={{ choice: { kind }, isButtonPeriod: true, chooseButton: choose }} shopRow={dropdown} inRow={wide} />
  };
}

// What is chosen, for a read that must never stand under another period, shop or right.
export const choiceKey = ({ shops, period, seesProfit }) => `${shops?.filter(({ whole }) => whole).map(({ id }) => id).join(" ")}|${period.start}|${period.end}|${seesProfit}`;

// The rows of Undone and changed for what is chosen, null while they are read. The old ones stay until newer ones of the
// same choice are here. wanted: false for a person without the right view_changes.
export function useUndoneAndChanged(choice, wanted) {
  const { ready, shops, period, seesProfit, version } = choice;
  const [found, setFound] = useState(null);
  const key = choiceKey(choice);
  const read = Boolean(wanted && ready && shops);
  useEffect(() => {
    if (!read) return undefined;
    let live = true;
    readUndoneAndChanged({ shops, period, seesProfit })
      .then((rows) => { if (live) setFound({ key, rows }); }, (error) => console.warn("What was changed could not be read.", error?.message ?? error));
    return () => { live = false; };
  }, [read, key, version]);
  return found?.key === key ? found.rows : null;
}

// The last list the page Undone and changed showed: { userId, kind, view, ids, rows }. Kept while the app runs, never written.
let lastList = null;

const saysCost = ({ kind, as }) => kind === "cost" || (kind === "deliveryCorrected" && as === "money");
const ofShops = (rows, ids) => rows.filter(({ key }) => ids.some((id) => key.startsWith(`${id}-`)));

/**
 * Pure. What the page shows: { rows, kind, kept } (kind: the period the rows are of; kept: they are of before), or null:
 * Loading…. rows: the new ones, null while they are read. While a shop is read or loaded again the last list stays: whole
 * until there are new rows, then the rows of a shop that is still loading. It is only for the person it was made for, and
 * without the right to see profit no row of it says a cost.
 */
export function changesToShow({ rows, shops, kind, view, seesProfit, userId, last }) {
  const before = last && last.userId === userId ? { ...last, rows: seesProfit ? last.rows : last.rows.filter((row) => !saysCost(row)) } : null;
  if (!rows) return before && { rows: before.rows, kind: before.kind, kept: true };
  const loading = (shops ?? []).filter(({ whole }) => !whole).map(({ id }) => id);
  if (!loading.length) return { rows, kind, kept: false };
  const known = before?.kind === kind && loading.some((id) => before.ids.includes(id));
  const all = known ? newestFirst([...rows, ...ofShops(before.rows, loading)]) : rows;
  // Nothing found is only said when every shop shown was on this phone.
  return all.length || (known && before.view === view) ? { rows: all, kind, kept: true } : null;
}

// Undone and changed as its page shows it: changesToShow.
export function useChangesPage(choice, wanted) {
  const { shops, kind, view, seesProfit } = choice;
  const rows = useUndoneAndChanged(choice, wanted);
  const { userId } = getAuthState();
  const shown = wanted ? changesToShow({ rows, shops, kind, view, seesProfit, userId, last: lastList }) : null;
  useEffect(() => {
    if (rows && shops?.every(({ whole }) => whole)) lastList = { userId, kind, view, ids: shops.map(({ id }) => id), rows };
  }, [rows, shops, kind, view, userId]);
  return shown;
}
