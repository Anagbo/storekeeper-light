// Wiring 85 (Your shops): switching the open shop. The open shop's sync stops first (only the open
// shop syncs), then openShop waits for any save in progress, moves `db` to the other shop and closes
// the old one; the app remounts on Home with the other shop's data (App.jsx keys it by generation).
// Nothing is deleted: the old shop's records, drafts and unsent sales stay in its own database.
import { getShopState } from "../db/shopState.js";
import { openShop } from "../db/shops.js";
import { startShopSync, stopShopSync } from "./engine.js";
import { setStartRoute } from "./signInFlow.js";

// Returns true when another shop was opened.
// When the other shop cannot be opened the open one stays open and syncs again.
export async function switchShop(shopId, { open = openShop, stopSync = stopShopSync, startSync = startShopSync, startRoute = null } = {}) {
  const current = getShopState().shopId;
  if (typeof shopId !== "string" || !shopId || shopId === current) return false;
  stopSync();
  setStartRoute(startRoute);
  try {
    await open(shopId);
  } catch (error) {
    setStartRoute(null);
    if (current) startSync(current);
    throw error;
  }
  return true;
}
