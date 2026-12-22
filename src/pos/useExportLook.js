import { useSyncExternalStore } from "react";
import { NO_LOOKS } from "../db/shopLooks.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { exportLookKey } from "../export/exportLook.js";
import { usePlanAllows } from "../sync/role.js";
import { useShopLooks } from "./useShopLooks.js";

// The look the open shop's Excel files are drawn in, or null until its record is read (as useShopPaletteKey).
export function useExportLook() {
  const shopId = useSyncExternalStore(subscribeShop, () => getShopState().shopId);
  const looks = useShopLooks();
  const planAllows = usePlanAllows("choose_export_look");
  return exportLookKey({ shopId, exportLook: looks === NO_LOOKS ? undefined : looks.exportLook, planAllows });
}
