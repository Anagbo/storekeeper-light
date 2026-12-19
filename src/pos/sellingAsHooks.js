import { useEffect, useState, useSyncExternalStore } from "react";
import { currentShopDatabase, db } from "../db/db.js";
import { isOtherSellerChosen } from "../db/envelope.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { loadSellerList, sellerListOf, subscribeSellerList } from "../sync/sellerList.js";
import { getSellingAs, subscribeSellingAs } from "../sync/sellingAs.js";

// Shared phone (wiring 15, 87, 88): the open shop's seller list and who is selling, for the screens.

function subscribeList(listener) {
  const stops = [subscribeSellerList(listener), subscribeShop(listener)];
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

// can() follows the signed-in account: what is the owner's alone is also hidden while somebody else is
// chosen on 87. null until that is known; true when it could not be read.
export function useOtherSellerChosen() {
  const { shared } = useSellerList();
  const sellerId = useSellingAs().seller?.userId ?? null;
  const [otherSeller, setOtherSeller] = useState(null);
  useEffect(() => {
    let live = true;
    isOtherSellerChosen(db).then(
      (other) => { if (live) setOtherSeller(other); },
      (error) => {
        console.error("Could not check who is selling.", error);
        if (live) setOtherSeller(true);
      }
    );
    return () => { live = false; };
  }, [shared, sellerId]);
  return otherSeller;
}
