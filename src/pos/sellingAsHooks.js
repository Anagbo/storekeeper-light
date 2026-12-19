import { useEffect, useSyncExternalStore } from "react";
import { currentShopDatabase } from "../db/db.js";
import { subscribeShopAccounts } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { subscribeAuth } from "../sync/auth.js";
import { loadSellerList, sellerListOf, subscribeSellerList } from "../sync/sellerList.js";
import { getSellingAs, subscribeSellingAs } from "../sync/sellingAs.js";

// Shared phone (wiring 15, 87, 88): the open shop's seller list and who is selling, for the screens.

// Who is signed in counts too: an owner's session never uses the list (sellerListOf).
function subscribeList(listener) {
  const stops = [subscribeSellerList(listener), subscribeShop(listener), subscribeAuth(listener), subscribeShopAccounts(listener)];
  return () => stops.forEach((stop) => stop());
}

// The open shop's kept list ({ loaded, shared, sellers }); read from the shop's database once per shop.
export function useSellerList() {
  const list = useSyncExternalStore(subscribeList, () => sellerListOf(getShopState().shopId));
  const { shopId } = getShopState();
  useEffect(() => {
    if (list.loaded || !shopId) return;
    loadSellerList(currentShopDatabase()).catch(() => {});
  }, [shopId, list.loaded]);
  return list;
}

export function useSellingAs() {
  return useSyncExternalStore(subscribeSellingAs, getSellingAs);
}
