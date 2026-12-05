// Wiring 85 (Your shops): switching the open shop. The open shop's sync stops first (only the open
// shop syncs), then openShop waits for any save in progress, moves `db` to the other shop and closes
// the old one; the app remounts on Home with the other shop's data (App.jsx keys it by generation).
// Nothing is deleted: the old shop's records, drafts and unsent sales stay in its own database.
import { appDb } from "../db/appDb.js";
import { setPreference } from "../db/preferences.js";
import { currentShopCountry, getShopState } from "../db/shopState.js";
import { createShop, openShop } from "../db/shops.js";
import { addShop } from "./auth.js";
import { startShopSync, stopShopSync } from "./engine.js";
import { setStartRoute } from "./signInFlow.js";

// Wiring 86 Add a shop: the server first (it needs a connection; its new access token already covers
// the shop), then the shop on this phone (its town kept here), then it opens empty on Home: no first-run
// setup. The id is the caller's, so trying again after a failure adds the same shop, never a second one.
export async function addShopAndOpen({ shopId, name, town = "" }, {
  add = addShop,
  create = createShop,
  isListed = async (id) => Boolean(await appDb.shops.get(id)),
  switchTo = switchShop,
  markSetupDone = () => setPreference("posSetupCompleted", true)
} = {}) {
  const country = currentShopCountry();
  const shopName = String(name ?? "").trim();
  await add({ shopId, shopName, country });
  if (!(await isListed(shopId))) await create(shopName, { id: shopId, country, town });
  await switchTo(shopId, { startRoute: { route: "Home", params: { newShop: true } } });
  await markSetupDone();
  return shopId;
}

// Returns true when another shop was opened.
// When the other shop cannot be opened the open one stays open and syncs again.
// The owner's own choice in Your shops: the only caller that may open a parked shop (ownerChoice;
// openShop still refuses it outside a signed-in owner session).
export async function switchShop(shopId, { open = openShop, stopSync = stopShopSync, startSync = startShopSync, startRoute = null } = {}) {
  const current = getShopState().shopId;
  if (typeof shopId !== "string" || !shopId || shopId === current) return false;
  stopSync();
  setStartRoute(startRoute);
  try {
    await open(shopId, { ownerChoice: true });
  } catch (error) {
    setStartRoute(null);
    if (current) startSync(current);
    throw error;
  }
  return true;
}
