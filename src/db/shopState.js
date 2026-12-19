// Data model 1G-1: which shop is open, without Dexie, so App.jsx can follow it from the first chunk.
// Only src/db/shops.js changes it (and remountApp, below).
import { DEFAULT_COUNTRY } from "../lib/countries.js";

// country, currency and currencyExponent (1G-2) are the open shop's; null until a shop is opened, which
// formatGhs and the phone rule read as Ghana (src/lib/countries.js DEFAULT_COUNTRY).
// parked: the open shop is a parked local shop (src/db/shops.js isParked), opened by an owner from Your shops.
// address and phone: the open shop's optional details for the text receipt (rules_global.receipt_identity).
let state = { shopId: null, name: "", parked: false, country: null, currency: null, currencyExponent: null, address: "", phone: "", generation: 0 };
const listeners = new Set();

export function getShopState() {
  return state;
}

export function updateShopState(changes) {
  state = { ...state, ...changes };
  for (const listener of [...listeners]) listener();
}

// The open shop's country code (ISO 3166 alpha-2) for the phone rule; Ghana when none is open.
export function currentShopCountry() {
  return state.country ?? DEFAULT_COUNTRY;
}

export function subscribeShop(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Changes on every switch (openShop, closeShop) and on remountApp; the key of the app tree.
export function shopGeneration() {
  return state.generation;
}

// The same shop, every screen drawn again from the start (src/sync/ownerLock.js, when the phone locks): the
// history, the drafts and every figure a screen had loaded go, as on a shop switch.
export function remountApp() {
  updateShopState({ generation: state.generation + 1 });
}
