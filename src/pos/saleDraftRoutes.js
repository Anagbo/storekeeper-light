import { clearSaleDraft, getSaleDraft, keptDraftsOf, patchSaleDraft, saleDraftFor, SALE_DRAFT_KEYS, setKeptDrafts } from "./saleDraft.js";
import { amountFromItems, POS_ROUTES, START_ROOT, withKeptDraft } from "./routes.js";
import { repriceSaleParams } from "../lib/salePricing.js";

// The seam between the route state (routes.js, the stack of screens) and the sale-draft store (saleDraft.js).
// The route functions keep working on params as before; PosApp puts the draft in before a change is computed
// (kept drafts) and takes it out after it (every draft value in a params object goes to the store), so no
// draft value stays in the route state, and a screen is drawn with the store's values as its params.

// A saved sale (cash, MoMo, split without Owe) or a saved credit sale: the draft ends here.
const SALE_RESULT_ROUTES = new Set([POS_ROUTES.SaleRecorded, POS_ROUTES.CreditSaved]);

function without(params, keys) {
  const rest = { ...params };
  for (const key of keys) delete rest[key];
  return rest;
}

// The route functions read the draft in the params of the screens (backRoute, keepDraftOnBack,
// withKeptDraft, amountFromItems): every screen of the stack that has draft values, and the kept drafts,
// are put back in its params for the length of one change. absorbSaleDraft takes them out again.
export function withStoredKept(state) {
  const kept = keptDraftsOf();
  const hasKept = Object.keys(kept).length > 0;
  function put(entry) {
    const values = saleDraftFor(entry.current);
    if (!Object.keys(values).length) return entry;
    return { ...entry, params: { ...entry.params, ...values } };
  }
  const history = state.history.map(put);
  const current = put({ current: state.current, params: state.params });
  const params = hasKept ? { ...current.params, keptDrafts: kept } : current.params;
  return { current: state.current, params, history };
}

// The page of Sell the sale in progress was last on: 15 or 20, which each keep their own amount and lines in the store.
// The history cannot say it: a tab of the phone starts a fresh one. The start (startRoot) is neither yet.
let lastSellPage = null;
function noteSellPage({ current, params }) {
  if ((current === POS_ROUTES.Sell && params?.[START_ROOT] !== true) || current === POS_ROUTES.SellWithItems) lastSellPage = current;
}

// Takes every draft value out of the route state into the store. A saved sale ends the draft.
export function absorbSaleDraft(state) {
  noteSellPage(state);
  // 30 in view mode (V2-4, viewSaleId) shows a sale saved earlier: nothing ends here (the strip stays).
  if (SALE_RESULT_ROUTES.has(state.current) && !state.params?.viewSaleId) clearSaleDraft();
  let changed = false;
  let kept;
  function strip(entry) {
    const original = entry.params ?? {};
    let params = original;
    const keys = SALE_DRAFT_KEYS[entry.current];
    if (keys) {
      const patch = {};
      for (const key of keys) if (key in params) patch[key] = params[key];
      if (Object.keys(patch).length) {
        patchSaleDraft(entry.current, patch);
        params = without(params, Object.keys(patch));
      }
    }
    if ("keptDrafts" in params) {
      kept = params.keptDrafts;
      params = without(params, ["keptDrafts"]);
    }
    if (params === original) return entry;
    changed = true;
    return { ...entry, params };
  }
  const history = state.history.map(strip);
  const current = strip({ current: state.current, params: state.params });
  if (kept !== undefined) setKeptDrafts(kept);
  if (!changed) return state;
  return { current: state.current, params: current.params, history };
}

// The screen is drawn with its draft values as part of its params.
export function withSaleDraft(state) {
  if (!SALE_DRAFT_KEYS[state.current]) return state;
  const kept = keptDraftsOf();
  const values = { ...saleDraftFor(state.current), ...(Object.keys(kept).length && { keptDrafts: kept }) };
  if (!Object.keys(values).length) return state;
  return { ...state, params: { ...state.params, ...values } };
}

// Sell opened (PosApp): `entry` is the Sell entry as it is pushed or started, onItems the answer of sellOpening.js.
// The sale in progress comes along, on the phone and on wide (sell_items_first 7). Opened in the mode it was left in, it
// is as it was left. Items after the keypad (15) gets what 15's own Items segment hands over: the typed amount as the
// Other amount line, and the items kept from 20. The keypad after Items gets what the Amount segment of 20 hands over:
// the items of the cart, kept, so 15 is the pay step with all of them.
export function openedSell(entry, onItems) {
  if (!onItems) {
    const cart = saleDraftFor(POS_ROUTES.SellWithItems);
    if (lastSellPage !== POS_ROUTES.SellWithItems || !cart.saleItems) return entry;
    const keypad = amountFromItems({ ...entry, current: POS_ROUTES.SellWithItems, params: { ...entry.params, ...cart, keptDrafts: keptDraftsOf() } });
    return { ...keypad, params: { ...entry.params, ...keypad.params } };
  }
  const typed = saleDraftFor(POS_ROUTES.Sell);
  // No keypad values: that sale has ended (saved, dropped, another shop or person).
  if (lastSellPage !== POS_ROUTES.Sell || !Object.keys(typed).length) return { ...entry, current: POS_ROUTES.SellWithItems };
  const { amountPesewas = 0, saleItems = [] } = typed;
  const params = withKeptDraft(POS_ROUTES.SellWithItems, { ...entry.params, amountPesewas, saleItems }, { keptDrafts: keptDraftsOf() });
  return { ...entry, current: POS_ROUTES.SellWithItems, params };
}

// Price levels: the screens a sale is still being built on. Elsewhere nothing is priced again: a saved sale shows as
// saved, and an amount already asked of the customer (MoMo) stays.
const PRICING_ROUTES = new Set([
  POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.HowMuchIsItem, POS_ROUTES.HowManyItem, POS_ROUTES.ReviewAndPay,
  POS_ROUTES.SplitPayment, POS_ROUTES.WhoOwesYou, POS_ROUTES.NewPerson, POS_ROUTES.WhenWillTheyPay, POS_ROUTES.ALittleAtATime
]);

// May the cart be priced again on the screen showing? Not for a debt (a collection, or one added by hand).
export function pricesSaleOn({ current, params }) {
  return PRICING_ROUTES.has(current) && !params?.debtId && !params?.manualDebt && !params?.installmentSplit;
}

// Every screen of the stack that holds the cart in its own params (55, 17, 16 and the rest), priced again.
// reprice(lines) -> lines. Returns `state` itself when nothing changes.
export function repriceRouteState(state, reprice) {
  let changed = false;
  function priced(entry) {
    const params = repriceSaleParams(entry.params, reprice);
    if (params === entry.params) return entry;
    changed = true;
    return { ...entry, params };
  }
  const history = state.history.map(priced);
  const current = priced({ current: state.current, params: state.params });
  return changed ? { current: state.current, params: current.params, history } : state;
}

// A sale that is gone (Leave on a draft that held received MoMo, Cancel sale).
export function dropSaleDraft() {
  clearSaleDraft();
}

export { getSaleDraft };
