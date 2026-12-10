import { DEFAULT_COUNTRY } from "../lib/countries.js";
import { isOwnerAccount } from "../sync/role.js";
import { appDb } from "./appDb.js";

const keyFor = (shopId) => `reconnectOwner:${shopId}`;

export async function readRememberedOwner(shopId) {
  return shopId ? (await appDb.meta.get(keyFor(shopId)))?.value ?? null : null;
}

export async function rememberOwner(shop, session) {
  if (!isOwnerAccount(session) || !session.phone || !session.shopIds.includes(shop.id)) return;
  const value = {
    shopId: shop.id, shopName: shop.name, country: shop.country ?? DEFAULT_COUNTRY,
    ownerUserId: session.userId, ownerName: session.name, ownerPhone: session.phone
  };
  await appDb.meta.put({ key: keyFor(shop.id), value });
}

export function forgetOwner(shopId) {
  return appDb.meta.delete(keyFor(shopId));
}
