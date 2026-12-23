import { getPreference } from "../db/preferences.js";
import { hasSellableProduct } from "../db/products.js";
import { getShopRecord } from "../db/shops.js";
import { isLocked } from "../sync/ownerLock.js";
import { isOwner } from "../sync/role.js";

// rules_global.wide_v2 “SELL OPENS BY THE SELLING CHOICE” (owner, 23 Dec 2026; sell_items_first 2 and 4): the ONE place
// that decides where Sell opens (true: Items, 20; false: the keypad, 15), for every way in: the start, the bottom bar,
// the sidebar, Home's Sell button, New sale.
// - No item that can be sold: the keypad.
// - The choice of 21 and Settings says Just numbers: the keypad, except for a person who must add items (as
//   useItemsRequired). With items, or nothing saved: Items.
// It is read each time, so a changed choice counts from the next opening, and PosApp draws nothing of Sell before the
// answer, so Sell is never drawn in one mode and then switched. When the shop cannot be read the keypad opens: it can
// always sell.
export async function sellOpensOnItems() {
  try {
    const [shop, hasItems] = await Promise.all([getShopRecord(), hasSellableProduct()]);
    if (!hasItems) return false;
    return shop?.sellMode !== "numbers" || (shop.requireItems === true && (isLocked() || !isOwner()));
  } catch (error) {
    console.error("Could not read where Sell opens.", error);
    return false;
  }
}

// The selling choice as the Settings row and the setup card on Home show it. stored: what is saved, or null (a shop from
// before the choice). shown: the same ("items" or "numbers"), or with nothing saved what Sell really does. Saves nothing.
export async function readSellChoice() {
  const stored = await getPreference("sellMode");
  return { stored, shown: stored ?? (await sellOpensOnItems() ? "items" : "numbers") };
}
