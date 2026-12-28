import { createContext, useSyncExternalStore } from "react";
import { currentShopId } from "../db/shops.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { saleLineCount } from "../lib/saleItems.js";
import { customerLevels } from "../lib/customerLevels.js";
import { repriceSaleParams } from "../lib/salePricing.js";

// rules_global.layout_v2 point 6: the SALE-DRAFT STORE. The sale in progress lives here, not in the route
// params, so it survives a tab switch, Back, Settings, the account sheet and every other trip away.
// Memory only: a reload starts empty (a persisted draft is later work).
//
// It holds, per screen as the route params held them (15 and 20 each have their own amount and cart; 20
// rewrites its amountPesewas with the cart total, so the two never share a key):
// - Sell (15): amountText and amountPesewas (the keypad as typed; the echo queue is gone because the store
//   answers at once), saleItems, creditReason, splitDraft;
// - SellWithItems (20): the cart (saleItems and its total), creditReason, splitDraft;
// - ReviewAndPay (55): paymentChoice, splitDraft, creditReason (the charge draft, below);
// - keptDrafts: what each screen leaves behind on Back (draft_survives_trip_away, routes.js KEPT_ON_BACK:
//   the credit reason and plan drafts, the received MoMo parts kept on 19, 25, 26 and 27, the Owe customer).
// The seller choice stays where it is (src/sync/sellingAs.js).
//
// Lifetime: cleared when the sale is saved (PosApp, a result screen opens), when Leave drops a draft that held
// received MoMo, on sign-out and on a shop switch (the draft belongs to the shop and the person it was
// started for: another one finds it empty), and on a reload. Emptying the cart (or the keypad amount) with the
// existing controls ends the sale in progress: the charge draft (55's choice, split draft and reason) goes with
// it, so the next sale never starts with them.
//
// layout_v2 point 8 (V2-3) THE CHARGE DRAFT: what Review and pay (55) holds, in the section of the 55 route.
// 55 reads and writes it here itself (chargeDraft, patchChargeDraft: useItemsSaleSave), never through its
// route params. The Back targets of 61, 17, 16, 18, 19, 27 and 62 still hand splitDraft and creditReason to the
// screen below as they always did (routes.js backRoute); on 55 the seam (saleDraftRoutes.js) moves them here.
// chargeOpen (step b): the phone's Review and pay sheet is open over Sell. Set when the sheet shows, kept while
// Owe, Split or MoMo continue to their full screens and on every trip away, cleared when the sheet is closed
// (Back, the phone's back, the dim area) and with the rest of the draft. Sell opened again with it set (a tab, the
// start) opens the sheet again with its own Next.
export const CHARGE_ROUTE = "ReviewAndPay";
export const CHARGE_KEYS = Object.freeze(["paymentChoice", "splitDraft", "creditReason", "chargeOpen"]);

export const SALE_DRAFT_KEYS = Object.freeze({
  Sell: Object.freeze(["amountText", "amountPesewas", "saleItems", "creditReason", "splitDraft"]),
  SellWithItems: Object.freeze(["amountPesewas", "saleItems", "creditReason", "splitDraft"]),
  // Review and pay (55) gets its cart and total from its own params (what Next sent); only the charge draft is
  // the store's there.
  [CHARGE_ROUTE]: CHARGE_KEYS
});

const EMPTY = Object.freeze({});
let draft = EMPTY;
let ownerKey = null;
const listeners = new Set();

// layout_v2 point 9 (V2-4) THE STRIP: the sale just recorded on Sell (a cash sale, a merchant-confirmed MoMo sale,
// a Cash + MoMo split with no Owe part). Not part of the draft (the badge never counts it), memory only:
// { transactionId, amountPesewas, transaction (the saved record, for today's receipt text), receiptFailed (the
// existing failed line, kept while the strip shows) }. It goes when the next item is added or an amount is
// typed (store, below), when the person leaves the Sell tab (PosApp), with the draft (sign-out, shop switch, a
// sale ended on 30 or 31) and on a reload. There is no timer.
let lastSale = null;

// The open shop and the person signed in.
export function currentOwnerKey() {
  const auth = getAuthState();
  return `${currentShopId() ?? ""}|${auth.state === "signedIn" ? auth.userId ?? "" : ""}`;
}

// The draft of another shop or person is never shown: it is dropped when the key moves.
function sync() {
  const key = currentOwnerKey();
  if (ownerKey === null) ownerKey = key;
  if (key !== ownerKey) {
    ownerKey = key;
    if (draft !== EMPTY) draft = EMPTY;
    lastSale = null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getSaleDraft() {
  sync();
  return draft;
}

function withPatch(section = EMPTY, patch) {
  let next = section;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      if (!(key in next)) continue;
      const { [key]: _removed, ...rest } = next;
      next = rest;
    } else if (next[key] !== value) {
      next = { ...next, [key]: value };
    }
  }
  return next === section ? section : next;
}

function store(next) {
  if (next === draft) return;
  // The cart or the keypad amount was emptied: the sale in progress ended, and its charge draft with it.
  if (next[CHARGE_ROUTE] && saleDraftProgress(draft) && !saleDraftProgress(next)) {
    const { [CHARGE_ROUTE]: _ended, ...rest } = next;
    next = rest;
  }
  const clean = Object.fromEntries(Object.entries(next).filter(([, section]) => Object.keys(section).length));
  draft = Object.keys(clean).length ? clean : EMPTY;
  // The strip goes as soon as the next sale starts: an item added or an amount typed (a 0 too).
  if (lastSale && (saleDraftProgress(draft) || (typeof draft.Sell?.amountText === "string" && draft.Sell.amountText !== ""))) lastSale = null;
  emit();
}

// Merges `patch` into one screen's values; a key set to undefined is removed.
export function patchSaleDraft(route, patch = {}) {
  sync();
  const section = withPatch(draft[route], patch);
  if (section === draft[route]) return;
  store({ ...draft, [route]: section });
}

// What each screen left behind on Back: the whole map is replaced.
export function setKeptDrafts(kept) {
  sync();
  const next = kept && typeof kept === "object" ? kept : EMPTY;
  if (next === draft.keptDrafts || (Object.keys(next).length === 0 && !draft.keptDrafts)) return;
  store({ ...draft, keptDrafts: next });
}

export function keptDraftsOf() {
  return getSaleDraft().keptDrafts ?? EMPTY;
}

// The values a screen reads as its params, besides the route's own.
export function saleDraftFor(route) {
  return getSaleDraft()[route] ?? EMPTY;
}

// The charge draft: what Review and pay (55) holds (CHARGE_KEYS).
export function chargeDraft(source = getSaleDraft()) {
  return source[CHARGE_ROUTE] ?? EMPTY;
}

// 55 writes its own values: only the charge keys; a key set to undefined is removed.
export function patchChargeDraft(patch = {}) {
  const own = Object.fromEntries(Object.entries(patch).filter(([key]) => CHARGE_KEYS.includes(key)));
  if (Object.keys(own).length) patchSaleDraft(CHARGE_ROUTE, own);
}

// The sheet was closed: chargeOpen goes, and the Sell screen that shows next puts focus back on its Next (a
// one-time note, not part of the draft).
let chargeJustClosed = false;
export function closeCharge() {
  patchChargeDraft({ chargeOpen: undefined });
  chargeJustClosed = true;
}
export function takeChargeClosed() {
  const closed = chargeJustClosed;
  chargeJustClosed = false;
  return closed;
}

export function clearSaleDraft() {
  sync();
  if (draft === EMPTY && !lastSale) return;
  draft = EMPTY;
  lastSale = null;
  emit();
}

// THE STRIP (layout_v2 point 9): the sale just recorded, or null.
export function getLastSale() {
  sync();
  return lastSale;
}

// A sale was saved and Sell shows next with the strip. The draft ends here (as on 30).
export function showLastSale(transaction) {
  sync();
  draft = EMPTY;
  lastSale = transaction?.id
    ? { transactionId: transaction.id, amountPesewas: transaction.amountPesewas, transaction, receiptFailed: "" }
    : null;
  emit();
}

// The existing failed line of Send receipt ("" when it worked), kept while the strip shows.
export function setLastSaleReceiptFailed(failed) {
  if (!lastSale || lastSale.receiptFailed === failed) return;
  lastSale = { ...lastSale, receiptFailed: failed };
  emit();
}

export function clearLastSale() {
  if (!lastSale) return;
  lastSale = null;
  emit();
}

export function useLastSale() {
  useSyncExternalStore(subscribeSaleDraft, getLastSale);
  useSyncExternalStore(subscribeAuth, currentOwnerKey);
  return getLastSale();
}

export function subscribeSaleDraft(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The draft as the screens read it; the Sell tab badge follows it.
export function useSaleDraft() {
  useSyncExternalStore(subscribeSaleDraft, getSaleDraft);
  useSyncExternalStore(subscribeAuth, currentOwnerKey);
  return getSaleDraft();
}

// THE CUSTOMER AND PRICE LEVEL of the sale in progress (price levels design, sections 8 and 10): a section of the
// draft, so they last and end as it does. customerId null: no customer chosen. priceLevelId null: the base level.
// Alone they are no sale in progress (no badge, no leave question). The level is resolved where it is read
// (effectiveLevelId), so one archived meanwhile counts as the base without being rewritten here.
const SALE_CUSTOMER = "saleCustomer";

export function saleCustomerOf(source = getSaleDraft()) {
  return { customerId: source[SALE_CUSTOMER]?.customerId ?? null, priceLevelId: source[SALE_CUSTOMER]?.priceLevelId ?? null };
}

// What each choice makes of the pair. Pure. levels: every level record held.
// A customer brings their own level; removing them keeps the level; a level chosen by hand leaves the customer.
export const withSaleCustomer = (customer, levels) => ({ customerId: customer.id, priceLevelId: customerLevels(customer, levels).start });
export const withoutSaleCustomer = (choice) => ({ ...choice, customerId: null });
export const withSaleLevel = (choice, levelId) => ({ ...choice, priceLevelId: levelId ?? null });

function patchSaleCustomer({ customerId, priceLevelId }) {
  patchSaleDraft(SALE_CUSTOMER, { customerId: customerId ?? undefined, priceLevelId: priceLevelId ?? undefined });
}

// WHO SET THE LEVEL: "default" (nothing chosen yet), "customer" (a chosen customer brought it) or "hand" (a level row).
// Only a level set by hand is asked about before a customer changes it. A section of its own, so it ends with the draft.
const SALE_LEVEL_ORIGIN = "saleLevelOrigin";
export const saleLevelSetBy = (source = getSaleDraft()) => source[SALE_LEVEL_ORIGIN]?.by ?? "default";

export function chooseSaleCustomer(customer, levels) {
  patchSaleDraft(SALE_LEVEL_ORIGIN, { by: "customer" });
  patchSaleCustomer(withSaleCustomer(customer, levels));
}
// The question answered Keep: the person is the sale's customer; the level and who set it stay.
export const keepSaleLevel = (customer) => patchSaleCustomer({ customerId: customer.id, priceLevelId: saleCustomerOf().priceLevelId });
// LINES AT THEIR OWN LEVEL (design section 13, point 8): productId -> the level id (null: the base). A line with no
// entry follows the sale's level, so every new line does. A section of its own, so it ends with the draft; a line taken
// out of the cart takes its entry with it (SellItemsParts).
const SALE_LINE_LEVELS = "saleLineLevels";
export const saleLineLevelsOf = (source = getSaleDraft()) => source[SALE_LINE_LEVELS] ?? EMPTY;
// levelId undefined: those lines follow the sale again.
export function setLineLevels(productIds, levelId) {
  patchSaleDraft(SALE_LINE_LEVELS, Object.fromEntries(productIds.map((productId) => [productId, levelId])));
}

// toBase: without change_sale_price_level a sale with no customer is at the base level (design section 13, point 7),
// and every line follows it.
export function removeSaleCustomer({ toBase = false } = {}) {
  if (toBase) {
    patchSaleDraft(SALE_LEVEL_ORIGIN, { by: undefined });
    setLineLevels(Object.keys(saleLineLevelsOf()), undefined);
  }
  patchSaleCustomer(toBase ? { customerId: null, priceLevelId: null } : withoutSaleCustomer(saleCustomerOf()));
}

// What choosing a person on the Sell sheet does to the level (section 13, points 6 and 7): "keep" it, take the
// person's "start", or "ask". allowed: the person's levels; level: the sale's. held: money already received or
// entered, so the prices stay for everyone. switches: change_sale_price_level; only then is anything asked.
export function sheetChoiceRule({ allowed, level, setBy, hadCustomer, switches, held }) {
  if (held) return "keep";
  const fits = allowed.includes(level);
  if (switches) return setBy !== "hand" ? "start" : fits ? "keep" : "ask";
  return fits && (hadCustomer || setBy === "hand") ? "keep" : "start";
}

// True while the sale in progress holds money (PosApp knows: the pay steps live in its routes).
export const SaleMoneyContext = createContext(false);
export function chooseSaleLevel(levelId) {
  patchSaleDraft(SALE_LEVEL_ORIGIN, { by: "hand" });
  patchSaleCustomer(withSaleLevel(saleCustomerOf(), levelId));
}

// The level of the sale moved: every cart the draft holds is priced again, the kept one of 20 too (15's pay step is
// built from it). The split draft of 55 takes the cart it is opened with, so it is not one. reprice(lines) -> lines.
export function repriceSaleDraft(reprice) {
  sync();
  let next = draft;
  for (const route of ["Sell", "SellWithItems"]) {
    const section = repriceSaleParams(next[route], reprice);
    if (section !== next[route]) next = { ...next, [route]: section };
  }
  const kept = next.keptDrafts?.SellWithItems;
  const cart = repriceSaleParams(kept?.draft, reprice);
  if (cart !== kept?.draft) next = { ...next, keptDrafts: { ...next.keptDrafts, SellWithItems: { ...kept, draft: cart } } };
  store(next);
}

// The item lines the person added (not the Other amount line that follows the keypad).
function itemLines(saleItems) {
  return Array.isArray(saleItems) ? saleItems.filter((line) => line?.productId !== null && line?.productId !== undefined) : [];
}

// A sale in progress: item lines in the cart (kept for 20 while 15 shows the keypad, or on 20 itself), or a
// keypad amount. null when nothing is held. The Sell tab badge is this.
export function saleDraftProgress(source = getSaleDraft()) {
  const cart = [source.SellWithItems?.saleItems, source.Sell?.saleItems, source.keptDrafts?.SellWithItems?.draft?.saleItems]
    .map(itemLines).find((lines) => lines.length) ?? [];
  if (cart.length) return { kind: "items", count: saleLineCount(cart) };
  const keypad = source.Sell ?? EMPTY;
  const typed = typeof keypad.amountText === "string" && /[1-9]/.test(keypad.amountText);
  if (typed || (Number.isSafeInteger(keypad.amountPesewas) && keypad.amountPesewas > 0)) return { kind: "amount", count: 0 };
  return null;
}

// Read by the test harness (tests/helpers/posAppHarness.js), which loads the app as its own bundle, as it reads
// __posBrowserBack: the draft a screen is drawn with. reset: a test that draws 55 by itself starts empty.
globalThis.__posSaleDraft = { get: getSaleDraft, lastSale: () => getLastSale(), reset: () => resetSaleDraft() };

// For tests: the owner key is read again, and the draft is empty.
export function resetSaleDraft() {
  draft = EMPTY;
  lastSale = null;
  ownerKey = null;
  chargeJustClosed = false;
  emit();
}
