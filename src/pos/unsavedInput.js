import { guardAsks } from "./leaveGuard.js";
import { saleDraftProgress } from "./saleDraft.js";
import { getReceivedMomoInDraft, POS_ROUTES } from "./routes.js";

// Wiring 85: switching shop remounts the app on Home, so whatever the open screens hold and have not
// saved is dropped. It is unsaved input when:
// - the screen registered values that differ from the saved ones (useLeaveGuard: an item, a count);
// - a draft holds MoMo money already received (16, 27, 19);
// - a sale, credit, collection or spent-money draft in the open screens has an amount or item lines.
const DRAFT_ROUTES = new Set([
  POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.ReviewAndPay, POS_ROUTES.SplitPayment,
  POS_ROUTES.WhoOwesYou, POS_ROUTES.NewPerson, POS_ROUTES.WhenWillTheyPay, POS_ROUTES.ALittleAtATime,
  POS_ROUTES.CollectPayment, POS_ROUTES.CollectPayPart, POS_ROUTES.ManualDebtAmount,
  POS_ROUTES.SpentMoney, POS_ROUTES.StockOnCredit, POS_ROUTES.StockArrived
]);

function draftHasInput(params = {}) {
  if (Number.isSafeInteger(params.amountPesewas) && params.amountPesewas > 0) return true;
  if (Array.isArray(params.saleItems) && params.saleItems.length) return true;
  return typeof params.amountText === "string" && /[1-9]/.test(params.amountText);
}

export function hasUnsavedInput(state, guardEntry = null) {
  if (guardAsks(guardEntry)) return true;
  if (!state) return false;
  // The sale in progress is in the sale-draft store (layout_v2 point 6), not in the route params.
  if (saleDraftProgress()) return true;
  if (getReceivedMomoInDraft(state) > 0) return true;
  const entries = [...(state.history ?? []), { current: state.current, params: state.params }];
  return entries.some((entry) => DRAFT_ROUTES.has(entry.current) && draftHasInput(entry.params));
}
