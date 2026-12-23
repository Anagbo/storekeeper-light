import { useEffect, useSyncExternalStore } from "react";
import { NO_LOOKS } from "../db/shopLooks.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { usePlanAllows } from "../sync/role.js";
import { applyPalette } from "../theme/applyPalette.js";
import { devChoice } from "../theme/devPalette.js";
import { rememberPalette } from "../theme/rememberedPalette.js";
import { shopPaletteKey } from "../theme/shopPalette.js";
import { useShopLooks } from "./useShopLooks.js";

// The open shop's palette, or null until its record is read. useShopLooks answers NO_LOOKS itself only before the
// first read; a shop that has not chosen gives another object with the same values.
export function useShopPaletteKey() {
  const shopId = useSyncExternalStore(subscribeShop, () => getShopState().shopId);
  const looks = useShopLooks();
  const planAllows = usePlanAllows("choose_palette");
  return shopPaletteKey({ shopId, appPalette: looks === NO_LOOKS ? undefined : looks.appPalette, planAllows });
}

// Draws the page in the open shop's palette (rules_global.looks_setting), for whoever uses the phone, locked too. It
// shows nothing itself. App.jsx renders it beside the app with a key per shop opened: a live query stays with the
// database it was made on, so a switch needs a new one.
export default function ShopPalette() {
  const key = useShopPaletteKey();
  useEffect(() => {
    if (!key) return;
    applyPalette((import.meta.env.DEV ? devChoice() : null) ?? key);
    // The next start paints it from its first frame.
    rememberPalette(key);
  }, [key]);
  return null;
}
