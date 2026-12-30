import { useEffect, useState, useSyncExternalStore } from "react";
import { currentShopName } from "../db/shops.js";
import { subscribeAuth } from "../sync/auth.js";
import { switchShop } from "../sync/shopSwitch.js";
import { loadViewerShops, subscribeViewerShops, viewerShopsState } from "../sync/viewerShops.js";
import { ShopDropdown, shopLabel } from "./MyMoneyShops.jsx";
import { POS_ROUTES } from "./routes.js";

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
  return switchShop(id, { startRoute: { route, params, under: REPORTS.has(route) ? POS_ROUTES.MoreDetails : undefined } })
    .catch((error) => console.warn("The shop could not be opened.", error?.message ?? error));
}

// The dropdown of a page that shows one shop, without All shops. Nothing with one shop.
export function ShopChoice({ route, layout }) {
  const { info } = useViewerShops();
  if (!info || info.shops.length < 2) return null;
  const options = shopOptions(info);
  if (!options.length) return null;
  return <ShopDropdown options={options} value={info.openId} onChoose={(id) => openShopOn(id, route)} className={layout.wide ? "w-60 shrink-0" : "w-full"} />;
}
