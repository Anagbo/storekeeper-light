import { useEffect, useState, useSyncExternalStore } from "react";
import { List } from "lucide-react";
import { currentShopName } from "../db/shops.js";
import { subscribeAuth } from "../sync/auth.js";
import { switchShop } from "../sync/shopSwitch.js";
import { loadViewerShops, setShopOpener, startViewerShops, subscribeViewerShops, viewerShopsState } from "../sync/viewerShops.js";
import { ACCOUNT_ROWS } from "./AccountSheet.jsx";
import { ShopDropdown, shopLabel } from "./MyMoneyShops.jsx";
import { createRouteState, POS_ROUTES, pushRoute } from "./routes.js";

// The shops of the owner who may only look (rules_global.view_only_owner), as they are on this phone now.

// info: { openId, shops: [{ id, name, whole }] }, null until it is read. work: what is loading. reads goes up when the
// records of a shop have changed.
export function useViewerShops() {
  const { work, reads } = useSyncExternalStore(subscribeViewerShops, viewerShopsState);
  const [sessions, setSessions] = useState(0);
  useEffect(() => subscribeAuth(() => setSessions((count) => count + 1)), []);
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let live = true;
    loadViewerShops().then((next) => { if (live) setInfo(next); }, (error) => console.warn("The shops could not be read.", error?.message ?? error));
    return () => { live = false; };
  }, [reads, sessions]);
  return { info, work, reads };
}

// The shops he can choose: the ones that are whole on this phone, and the open one, by name.
export function shopOptions({ openId, shops }) {
  return shops.filter(({ id, whole }) => whole || id === openId)
    .map(({ id, name }) => ({ value: id, label: shopLabel(id === openId ? currentShopName() || name : name) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// The page a report was opened from: Back goes there after another shop was chosen on it.
const REPORTS = new Set([POS_ROUTES.WhatSells, POS_ROUTES.CustomersAndSellers, POS_ROUTES.HowMyStockFared]);

export function openShopOn(id, route, params = {}) {
  const below = REPORTS.has(route) ? POS_ROUTES.MoreDetails : route === POS_ROUTES.UndoneAndChanged ? POS_ROUTES.Home : null;
  return switchShop(id, { startRoute: below ? pushRoute(createRouteState(below), route, params) : { route, params } })
    .catch((error) => console.warn("The shop could not be opened.", error?.message ?? error));
}

// The other pages that show one shop.
const PAGES = new Set([POS_ROUTES.MyItems, POS_ROUTES.PeopleWhoOweYou, POS_ROUTES.TodaysTransactions, POS_ROUTES.MoreDetails, ...REPORTS]);

// For PosApp.jsx, which has none of this in the first load: his shops load by themselves, and what puts the dropdown to
// the title row of a page (ShopChoiceContext), null on any page that is not one shop's.
// This file is fetched only for him, so his shops start loading when it is here (each Home that opens asks again).
setShopOpener(switchShop);
startViewerShops().catch(() => {});
export const viewerParts = {
  // The menu of the phone: his Home has no way to Today’s transactions (rules_global.view_only_owner point 6).
  menuRows: [{ route: POS_ROUTES.TodaysTransactions, label: "menu.transactions", icon: List }, ...ACCOUNT_ROWS],
  choiceOn: (route, layout) => (PAGES.has(route) ? (titleRow) => withChoice(titleRow, <ShopChoice route={route} layout={layout} />, layout.wide) : null)
};

// Under the title row on the phone, in it on wide (under it where both do not fit). titleRow null: the dropdown alone.
const withChoice = (titleRow, choice, wide) => (titleRow
  ? <div data-header-choice="" className={`flex min-w-0 ${wide ? "flex-wrap items-center justify-end gap-x-4 gap-y-3 [&>[data-header-bar]]:flex-1 [&>[data-header-bar]]:basis-80" : "flex-col gap-2.5"}`}>{titleRow}{choice}</div>
  : choice);

// The dropdown of a page that shows one shop, without All shops. Nothing with one shop.
function ShopChoice({ route, layout }) {
  const { info } = useViewerShops();
  if (!info || info.shops.length < 2) return null;
  const options = shopOptions(info);
  if (!options.length) return null;
  return <ShopDropdown options={options} value={info.openId} onChoose={(id) => openShopOn(id, route)} className={layout.wide ? "w-60 shrink-0" : "w-full"} />;
}
