// Pilot rule (owner, 2 Dec 2026): a phone belongs to one person per shop. Who last opened a shop's local
// data on this phone: the user who last signed in to it (src/db/shopAccounts.js), or, when nobody ever
// did, the shop's local owner id. null when it is not known, or when this phone has no data of the shop.
import Dexie from "dexie";
import { createShopDatabase } from "./db.js";
import { META_KEY } from "./meta.js";
import { loadShopAccounts, shopAccount } from "./shopAccounts.js";

async function localOwnerId(database) {
  await database.open();
  try {
    return (await database.meta.get(META_KEY))?.localOwnerActorId ?? null;
  } finally {
    database.close();
  }
}

export async function shopOpenerId(shopId) {
  const database = createShopDatabase(shopId);
  if (!(await Dexie.exists(database.name))) return null;
  const account = shopAccount(shopId);
  return account ? account.userId : localOwnerId(database);
}

// The shops among these whose local data was last opened by someone other than this user.
export async function shopsOpenedBySomeoneElse(shopIds, userId) {
  await loadShopAccounts();
  const found = [];
  for (const shopId of shopIds) {
    const opener = await shopOpenerId(shopId);
    if (opener && opener !== userId) found.push(shopId);
  }
  return found;
}

// True when the local data of any of these shops was last opened by someone other than this user.
export async function openedBySomeoneElse(shopIds, userId) {
  return (await shopsOpenedBySomeoneElse(shopIds, userId)).length > 0;
}
