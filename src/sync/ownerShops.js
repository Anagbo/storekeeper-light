// Wiring 85 and 86: the shops of the owner signed in to the open shop, as this phone knows them (its
// list of shops and who last signed in to each, src/db/shopAccounts.js), so it works signed out too.
// An account is an owner or a salesperson, never both: a salesperson, and a shop nobody ever signed in
// to (local only), get the open shop alone. Only an owner with two or more shops may switch; an owner
// with one shop may add one (Settings 47); a salesperson does neither.
import { useEffect, useState } from "react";
import { currentShopDatabase } from "../db/db.js";
import { shopAccount, subscribeShopAccounts } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { countUnsentSales, listShops } from "../db/shops.js";
import { isOwnerAccount } from "./role.js";

// Pure. rows: appDb.shops rows (oldest first). Returns the owner's rows, the open shop included.
export function ownerShopsFrom(rows, { currentId, accountOf }) {
  const me = accountOf(currentId);
  if (!me?.userId || !isOwnerAccount(me)) return { owner: false, shops: rows.filter((row) => row.id === currentId) };
  const shops = rows.filter((row) => {
    const account = accountOf(row.id);
    return account?.userId === me.userId && isOwnerAccount(account);
  });
  return { owner: true, shops };
}

// Each shop with its sales not sent: the open shop's counted now, the others' as kept when they closed.
export async function loadOwnerShops({ currentId = getShopState().shopId, accountOf = shopAccount, database = currentShopDatabase() } = {}) {
  const { owner, shops } = ownerShopsFrom(await listShops(), { currentId, accountOf });
  const openUnsent = await countUnsentSales(database).catch(() => 0);
  const withUnsent = shops.map((row) => ({
    id: row.id,
    name: row.name ?? "",
    town: row.town ?? "",
    unsentSales: row.id === currentId ? openUnsent : (Number.isSafeInteger(row.unsentSales) ? row.unsentSales : 0)
  }));
  return { owner, shops: withUnsent, canSwitch: owner && withUnsent.length >= 2, canAdd: owner && withUnsent.length === 1 };
}

const EMPTY = Object.freeze({ owner: false, shops: [], canSwitch: false, canAdd: false });

// Screens: the owner's shops, read again when the accounts or the open shop change, and on `reload`.
export function useOwnerShops(reload = 0) {
  const [state, setState] = useState(EMPTY);
  useEffect(() => {
    let live = true;
    const read = () => {
      loadOwnerShops().then((next) => { if (live) setState(next); }, (error) => console.warn("The shops could not be read.", error));
    };
    read();
    const stops = [subscribeShopAccounts(read), subscribeShop(read)];
    return () => {
      live = false;
      stops.forEach((stop) => stop());
    };
  }, [reload]);
  return state;
}
