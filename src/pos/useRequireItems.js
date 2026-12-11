import { useLiveQuery } from "dexie-react-hooks";
import { getShopRecord } from "../db/shops.js";

// rules_global.sell_items_first 4: the owner's "Salespeople must add items", a field of this shop's
// record (absent = false). Read live, so a pulled change shows at once.
export function useRequireItems() {
  return useLiveQuery(async () => (await getShopRecord())?.requireItems === true, [], false) === true;
}
