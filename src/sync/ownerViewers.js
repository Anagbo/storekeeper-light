// The calls of an owner about the owners who may only look (contract "The owner's calls", viewers.json and the others):
// asked only with the right manage_viewers. Loaded with Settings, never with the first load. A PIN goes to the server only.
import { currentShopCountry } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { ApiError, authorizedRequest } from "./auth.js";

// So many at a time, on every plan (contract); one who was removed does not count.
export const MOST_VIEWERS = 5;

const ofViewer = (id, call) => `/viewers/${encodeURIComponent(id)}/${call}`;

// Those there are now, by name: [{ id, name, phone, seesProfit, addedAt, lastSeenAt }]. null: this server or this plan
// has none of it; the rest of Staff and devices goes on.
export async function listViewers() {
  try {
    const viewers = await authorizedRequest("/viewers", { method: "GET" });
    return Array.isArray(viewers) ? viewers.filter((viewer) => typeof viewer?.id === "string" && viewer.id) : null;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

export async function addViewer({ name, phone, tempPin, seesProfit }) {
  const international = toInternationalPhone(phone, currentShopCountry());
  if (!international) throw new ApiError(0, "invalid_phone");
  return authorizedRequest("/viewers", { body: { name, phone: international, tempPin, seesProfit } });
}

export async function setViewerSeesProfit(id, seesProfit) {
  await authorizedRequest(ofViewer(id, "sees-profit"), { body: { seesProfit } });
}

export async function resetViewerPin(id, { tempPin }) {
  await authorizedRequest(ofViewer(id, "reset-pin"), { body: { tempPin } });
}

export async function removeViewer(id) {
  await authorizedRequest(ofViewer(id, "remove"));
}
