// rules_global.setup_checklist: what the owner still has to set up, for the card at the top of Home (22). This file is
// the check and comes with the first load; the card itself is a file of its own (SetupChecklistCard.jsx).
// Done means the thing exists; nothing is ever ticked by hand.
import { useEffect, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { appDb, SETUP_CHECKLIST_SKIPPED } from "../db/appDb.js";
import { db } from "../db/db.js";
import { setPreference } from "../db/preferences.js";
import { isSellableProduct } from "../db/products.js";
import { shopAccount } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { getShopRecord } from "../db/shops.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { isShopConnected } from "../sync/connection.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useCan, useIsOwner } from "../sync/role.js";
import { PHONE_REQUEST_ENABLED } from "./momoConfig.js";
import { readSellChoice } from "./sellOpening.js";
import { refreshStaffNamesIfDue, STAFF_NAMES_KEY } from "./staffNames.js";
import { useOnline } from "./useOnline.js";

// PRICE ROW LIMIT (owner 23 Dec 2026): with more items than this without a price, for example after a starter list, the
// price row is not there and not counted; each price is asked at the item's first sale. At this many or fewer it is back.
// Only this card has the limit: Items offers the starter list at every item count (rules_global.items_page point 4).
export const PRICE_ROW_LIMIT = 20;

// Pure. The rows in their order, from facts that are all known:
// sellMode ("items" With items, "numbers" Just numbers), itemCount, unpricedCount (items with “No price yet”),
// offersMomo (the app offers the owner 60), momoNumberSaved, connected, managesStaff, salespersonCount.
// done and total count the required rows; the salesperson row is optional and never counted, and there only in a connected
// shop (84 adds nobody without an account).
export function setupChecklist({ sellMode, itemCount, unpricedCount, offersMomo, momoNumberSaved, connected, managesStaff, salespersonCount }) {
  const withItems = sellMode === "items";
  const rows = [
    withItems && { id: "items", route: "MyItems", done: itemCount > 0 },
    withItems && unpricedCount > 0 && unpricedCount <= PRICE_ROW_LIMIT && { id: "prices", route: "MyItems", done: false, n: unpricedCount },
    offersMomo && { id: "momo", route: "MoMoSetup", done: momoNumberSaved },
    { id: "connect", route: "ConnectShop", done: connected },
    managesStaff && connected && { id: "staff", route: "AddSalesperson", done: salespersonCount > 0, optional: true }
  ].filter(Boolean);
  const required = rows.filter((row) => !row.optional);
  return { rows, done: required.filter((row) => row.done).length, total: required.length };
}

const isSavedNumber = (value) => typeof value === "string" && value.trim() !== "";

// The salespersons of the shop, or null when this phone cannot know: a shop never connected has none; a connected one
// has those of the last staff list the server sent (kept by staffNames.js), and without a list the answer is not known.
async function countKnownSalespersons(shopId, auth, connected) {
  if (!connected) return 0;
  const kept = await db.syncState.get(STAFF_NAMES_KEY);
  const ownerId = shopAccount(shopId)?.userId ?? auth.userId;
  if (!Array.isArray(kept?.staff) || !ownerId) return null;
  return kept.staff.filter((person) => person.userId !== ownerId && person.viewer !== true).length;
}

// Every stored fact, read together in one go.
export async function readSetupFacts(shopId, auth = getAuthState()) {
  const [skipped, record, products, connected, sellChoice] = await Promise.all([
    appDb.settings.get(SETUP_CHECKLIST_SKIPPED),
    getShopRecord(),
    db.products.toArray(),
    isShopConnected(shopId, auth),
    readSellChoice()
  ]);
  const items = products.filter(isSellableProduct);
  return {
    shopId,
    skipped: skipped?.value === true,
    // The answer the Settings row shows, also with nothing saved (sellOpening.js).
    sellMode: sellChoice.shown,
    itemCount: items.length,
    unpricedCount: items.filter((item) => itemPricePesewas(item) === null).length,
    // Either number: the one customers send to (63) or the one phone requests are paid out to (60).
    momoNumberSaved: isSavedNumber(record?.momoReceivingNumber) || isSavedNumber(record?.paystackPayoutNumber),
    connected,
    salespersonCount: await countKnownSalespersons(shopId, auth, connected)
  };
}

// “Skip for now”: the card is gone for good on this phone (appDb.settings: not synced, not in a backup).
export function skipSetupChecklist() {
  return setPreference(SETUP_CHECKLIST_SKIPPED, true);
}

const shopIdOf = () => getShopState().shopId;

// For Home. undefined: not known yet, so nothing may be drawn (never a guessed answer). null: known, and there is no
// card (not the owner, a locked phone, skipped, or every required row is done). Else the rows, done and total.
export function useSetupChecklist() {
  const shopId = useSyncExternalStore(subscribeShop, shopIdOf);
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const owner = useIsOwner();
  const locked = useIsLocked();
  const managesStaff = useCan("manage_staff");
  const offersMomo = useCan("change_shop_settings") && PHONE_REQUEST_ENABLED;
  const online = useOnline();
  const asks = owner && !locked && Boolean(shopId);
  const signedIn = auth.state === "signedIn";
  const facts = useLiveQuery(() => (asks ? readSetupFacts(shopId) : null), [asks, shopId, signedIn, auth.userId]);
  // Facts of the shop that was open before are not this shop's.
  const known = asks && facts?.shopId === shopId && !facts.skipped ? facts : null;
  const list = known ? setupChecklist({ ...known, offersMomo, managesStaff }) : null;
  const unfinished = list !== null && list.done < list.total;

  // The staff list, only while the card has a use for it; staffNames.js asks at most once every 5 minutes.
  const asksStaff = unfinished && managesStaff && known.connected && signedIn;
  useEffect(() => {
    if (asksStaff) void refreshStaffNamesIfDue({ owner: true, online });
  }, [asksStaff, online, shopId]);

  if (!asks) return null;
  if (facts?.shopId !== shopId) return undefined;
  if (!unfinished) return null;
  return managesStaff && known.salespersonCount === null ? undefined : list;
}
