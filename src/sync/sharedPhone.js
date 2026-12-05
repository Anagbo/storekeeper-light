// The owner's shared phone calls (docs/handoff/contract/README.md, "Shared phone"): per phone and per
// shop, capability manage_staff. Every change needs a connection and nothing is kept on this phone. A
// seller PIN is only passed through to the one request that sets it: never stored, logged or returned.
import { authorizedRequest } from "./auth.js";

const phonePath = (shopId, deviceId) => `/shops/${encodeURIComponent(shopId)}/devices/${encodeURIComponent(deviceId)}`;
const sellerPath = (shopId, deviceId, userId) => `${phonePath(shopId, deviceId)}/sellers/${encodeURIComponent(userId)}`;

// 200 with { deviceId, shopId, shared, sellers: [{ userId, name, pinSet }] }; 404 not_found when no
// salesperson of the shop is signed in on the phone.
export function getPhoneSellers(shopId, deviceId) {
  return authorizedRequest(`${phonePath(shopId, deviceId)}/sellers`, { method: "GET" });
}

// { shared }: 204. Switching off works on any plan.
export async function setPhoneShared(shopId, deviceId, shared) {
  await authorizedRequest(`${phonePath(shopId, deviceId)}/shared`, { body: { shared: Boolean(shared) } });
}

// { userId } of a salesperson of the shop: 204. They have no seller PIN yet.
export async function addPhoneSeller(shopId, deviceId, userId) {
  await authorizedRequest(`${phonePath(shopId, deviceId)}/sellers`, { body: { userId } });
}

// No request body: 204. Works on any plan; their seller PIN is cleared.
export async function removePhoneSeller(shopId, deviceId, userId) {
  await authorizedRequest(`${sellerPath(shopId, deviceId, userId)}/remove`);
}

// { pin }, 4 digits: 204. Sets or resets the seller PIN.
export async function setSellerPin(shopId, deviceId, userId, pin) {
  await authorizedRequest(`${sellerPath(shopId, deviceId, userId)}/pin`, { body: { pin } });
}
