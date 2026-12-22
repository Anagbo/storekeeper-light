import { useLiveQuery } from "dexie-react-hooks";
import { getShopLooks, NO_LOOKS } from "../db/shopLooks.js";

// rules_global.looks_setting: the shop's chosen looks, { appPalette, exportLook }, null = not chosen. Read live
// from the shop record like useRequireItems, so a change pulled from another phone shows at once.
export function useShopLooks() {
  return useLiveQuery(getShopLooks, [], NO_LOOKS);
}
