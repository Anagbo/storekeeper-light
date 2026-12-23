// Wiring 85 and 86: the shops of the owner signed in to the open shop, as this phone knows them (its
// list of shops and who last signed in to each, src/db/shopAccounts.js), so it works signed out too.
// An account is an owner or a salesperson, never both: a salesperson, and a shop nobody ever signed in
// to (local only), get the open shop alone. Only an owner with two or more shops may switch; every
// such owner may add one, whatever the number of shops (Settings 47); a salesperson does neither.
import { useEffect, useState } from "react";
import { currentShopDatabase } from "../db/db.js";
import { shopAccount, subscribeShopAccounts } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { countUnsentSales, isParked, listShops } from "../db/shops.js";
import { getAuthState, subscribeAuth } from "./auth.js";
import { subscribeOwnerLock } from "./ownerLock.js";
import { can, isOwnerAccount, isOwnerSession } from "./role.js";

// Pure. rows: appDb.shops rows (oldest first). Returns the owner's rows, the open shop included.
// Parked shops (wiring 74, 85, 90): listed only in a signed-in owner session (`ownerSession`, { userId }
// or null), never for a salesperson. With a parked shop open, that session is whose shops are listed.
export function ownerShopsFrom(rows, { currentId, accountOf, ownerSession = null }) {
  const currentParked = isParked(rows.find((row) => row.id === currentId));
  const me = currentParked ? (ownerSession?.userId ? { userId: ownerSession.userId, role: "owner" } : null) : accountOf(currentId);
  if (!me?.userId || !isOwnerAccount(me)) return { owner: false, shops: rows.filter((row) => row.id === currentId) };
  const parkedListed = ownerSession?.userId === me.userId;
  const shops = rows.filter((row) => {
    if (isParked(row)) return parkedListed;
    const account = accountOf(row.id);
    return account?.userId === me.userId && isOwnerAccount(account);
  });
  return { owner: true, shops };
}

function signedInOwner(auth = getAuthState()) {
  return isOwnerSession(auth) && auth.userId ? { userId: auth.userId } : null;
}

// Each shop with its sales not sent: the open shop's counted now, the others' as kept when they closed.
// A parked shop never sends, so it has no "not sent" line: its tag says it stays on this phone.
export async function loadOwnerShops({ currentId = getShopState().shopId, accountOf = shopAccount, database = currentShopDatabase(), ownerSession = signedInOwner() } = {}) {
  const { owner, shops } = ownerShopsFrom(await listShops(), { currentId, accountOf, ownerSession });
  const openUnsent = await countUnsentSales(database).catch(() => 0);
  const withUnsent = shops.map((row) => ({
    id: row.id,
    name: row.name ?? "",
    parked: isParked(row),
    unsentSales: isParked(row) ? 0 : row.id === currentId ? openUnsent : (Number.isSafeInteger(row.unsentSales) ? row.unsentSales : 0)
  }));
  // The shop switcher and Add a shop are manage_shops; whose shops are listed stays the owner's.
  const manages = owner && can("manage_shops");
  return { owner, shops: withUnsent, canSwitch: manages && withUnsent.length >= 2, canAdd: manages };
}

const EMPTY = Object.freeze({ owner: false, shops: [], canSwitch: false, canAdd: false, read: false });

// Screens: the owner's shops, read again when the accounts, the open shop or the owner lock change, and
// on `reload`. read: the first answer is there (also when it could not be read), for a page that waits for it.
export function useOwnerShops(reload = 0) {
  const [state, setState] = useState(EMPTY);
  useEffect(() => {
    let live = true;
    const read = () => {
      loadOwnerShops().then((next) => { if (live) setState({ ...next, read: true }); }, (error) => {
        console.warn("The shops could not be read.", error);
        if (live) setState((last) => ({ ...last, read: true }));
      });
    };
    read();
    // The owner lock too: canSwitch and canAdd are kept here, so a lock must work them out again.
    const stops = [subscribeShopAccounts(read), subscribeShop(read), subscribeAuth(read), subscribeOwnerLock(read)];
    return () => {
      live = false;
      stops.forEach((stop) => stop());
    };
  }, [reload]);
  return state;
}
