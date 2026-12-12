import { currentShopDatabase } from "../db/db.js";
import { readRememberedOwner } from "../db/rememberedOwner.js";
import { shopAccount } from "../db/shopAccounts.js";
import { getShopState } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { ApiError, registerShop } from "./auth.js";
import { startShopSync } from "./engine.js";
import { startResend } from "./resend.js";
import { isOwnerAccount } from "./role.js";
import { FIRST_REQUEST_TIMEOUT_MS } from "./syncPolicy.js";

// Load once for the open shop. A salesperson's phone and a pre-upgrade phone
// without a successful owner sign-in have no eligible owner.
export async function reconnectOwner(shopId = getShopState().shopId) {
  const account = shopAccount(shopId);
  if (!isOwnerAccount(account)) return null;
  const owner = await readRememberedOwner(shopId);
  return owner?.ownerUserId === account.userId ? owner : null;
}

export function canReconnect({ typedPhone, rememberedOwner }) {
  return Boolean(rememberedOwner?.shopId && rememberedOwner.ownerUserId && rememberedOwner.ownerPhone &&
    toInternationalPhone(typedPhone, rememberedOwner.country) === rememberedOwner.ownerPhone);
}

let reconnecting = false;
const registrationErrors = new Set([
  "registration_failed", "user_id_taken", "phone_in_use", "shop_exists", "invalid_phone",
  "invalid_pin", "invalid_name", "invalid_userId", "invalid_shopId", "invalid_shopName",
  "invalid_country", "invalid_deviceId", "invalid_deviceName", "invalid_body",
  "device_revoked", "too_many_attempts", "no_server_address", "invalid_session",
  // rules_global.weak_pin: the chosen PIN is too easy to guess; 93 says so under the PIN boxes.
  "pin_too_weak",
  // rules_global.server_busy: 503 busy is "try again in a moment", not a refusal.
  "busy"
]);

export async function reconnectShop({ name, pin }) {
  if (reconnecting) return;
  reconnecting = true;
  try {
    const database = currentShopDatabase();
    const owner = await reconnectOwner(database.shopId);
    if (!owner || getShopState().parked) throw new ApiError(0, "invalid_userId");
    const reply = await registerShop({
      shopId: owner.shopId, shopName: owner.shopName, country: owner.country,
      userId: owner.ownerUserId, phone: owner.ownerPhone, name: name ?? owner.ownerName, pin
    }, {
      signal: AbortSignal.timeout(FIRST_REQUEST_TIMEOUT_MS),
      prepareResend: () => {
        if (database !== currentShopDatabase()) throw new ApiError(0, "invalid_userId");
        return startResend(database, Date.now(), { freshRegistration: true });
      }
    });
    // The session is committed and the queue is durable. Interrupted transfers
    // resume through the engine, including when this shop is next opened.
    if (database === currentShopDatabase()) void startShopSync(owner.shopId).run("signIn");
    return reply;
  } catch (error) {
    // A response or a transport exception can echo the request. Only contract
    // codes leave this operation, never the body or a transport's message.
    if (!(error instanceof ApiError)) throw new Error("Could not complete the reconnect request.");
    const safeCode = registrationErrors.has(error.code) ? error.code : (error.code ? "registration_refused" : "");
    throw new ApiError(error.status, safeCode);
  } finally {
    reconnecting = false;
  }
}
