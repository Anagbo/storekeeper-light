import { cleanCreditReason } from "../lib/creditReason.js";
import { nameWithQuantity } from "../lib/quantity.js";

// Wiring 18 "Reason on 18" (16 Nov 2026): what the credit is for, in the draft (route params).
// Three cases:
//   field - a keypad sale on credit or the Owe part of a split (a cart holding only the "Other amount"
//           line counts as a keypad sale): the "What for?" field, kept as params.creditReason.
//   items - a sale with real items: every line of the sale, read-only.
//   note  - Add debt or + Add to debt: what was typed on 53, read-only ("" = no row).
// FOR LISTS EVERY LINE OF THE SALE (14 Dec 2026): a sale with a real item names every line, the typed
// Other amount line included, in the order of the sale (Review and pay order: the typed amount first).
const namedLines = (params) => (Array.isArray(params.saleItems) ? params.saleItems : [])
  .filter((item) => item && typeof item.name === "string" && item.name.trim());
const realItems = (params) => namedLines(params).filter((item) => item.productId !== null);

export function formatItemsReason(items) {
  return items.map((item) => nameWithQuantity(item.name, item.quantityMilli, item.unit)).join(", ");
}

export function getCreditReasonCase(params = {}) {
  if (params.manualDebt) return { kind: "note", text: typeof params.note === "string" ? params.note.trim() : "" };
  if (realItems(params).length) return { kind: "items", text: formatItemsReason(namedLines(params)) };
  return { kind: "field", text: cleanCreditReason(params.creditReason) };
}

// The reason a sale writer saves in creditReason: only the typed one (field case).
export function getSaleCreditReason(params = {}) {
  const reasonCase = getCreditReasonCase(params);
  return reasonCase.kind === "field" ? reasonCase.text : "";
}
