import { readRememberedOwner } from "../db/rememberedOwner.js";
import { shopAccount } from "../db/shopAccounts.js";
import { getShopState } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";

// Load once for the open shop. A salesperson's phone and a pre-upgrade phone
// without a successful owner sign-in have no eligible owner.
export async function reconnectOwner(shopId = getShopState().shopId) {
  const account = shopAccount(shopId);
  if (account?.role !== "owner") return null;
  const owner = await readRememberedOwner(shopId);
  return owner?.ownerUserId === account.userId ? owner : null;
}

export function canReconnect({ typedPhone, rememberedOwner }) {
  return Boolean(rememberedOwner?.shopId && rememberedOwner.ownerUserId && rememberedOwner.ownerPhone &&
    toInternationalPhone(typedPhone, rememberedOwner.country) === rememberedOwner.ownerPhone);
}
