import { hasSellableProduct } from "../db/products.js";

// rules_global.sell_items_first 2: the ONE place that decides where Sell opens (true: Items, 20; false: the keypad, 15),
// for every way in: the start, the bottom bar, the sidebar, Home's Sell button, New sale. It is read each time, and
// PosApp draws nothing of Sell before the answer, so Sell is never drawn in one mode and then switched. When the shop
// cannot be read the keypad opens: it can always sell.
export async function sellOpensOnItems() {
  try {
    return await hasSellableProduct();
  } catch (error) {
    console.error("Could not read where Sell opens.", error);
    return false;
  }
}
