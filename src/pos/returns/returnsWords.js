// The words of the return screens (confirmed by the owner, 31 Dec 2026), added to the one list of texts when the first of
// them is fetched. The two settings are with the words of Settings and the two titles of Not sent with its own (i18n.js).
import { addTexts } from "../startTexts.js";

export { posText } from "../i18n.js";

addTexts({
  "returns.title": "Return items",
  "returns.toReturn": "to return",
  "returns.toReturnUpTo": "to return (up to {n})",
  "returns.already": "{n} already returned",
  "returns.sold": "Sold {n}",
  "returns.moneyBack": "Money back",
  "returns.where": "Where do they go?",
  "returns.shelf": "Back on the shelf",
  "returns.damaged": "Damaged",
  "returns.offDebt": "Taken off what {name} owes",
  "returns.refundedTo": "Refunded to {name}",
  "returns.refundedBy": "Refunded by",
  "returns.record": "Record return",
  "returns.recorded": "Return recorded",
  "returns.refunded.cash": "Refunded (cash)",
  "returns.refunded.momo": "Refunded (MoMo)",
  "returns.nowOwes": "{name} now owes",
  "returns.undo": "Undo this return",
  "returns.undoQuestion": "Undo this return?",
  "returns.itemGone": "This item is no longer in your shop.",
  "returns.tooOld": "This sale is too old for you to return. Ask the owner.",
  "returns.allReturned": "Everything on this sale was already returned.",
  "returns.otherPhone": "This item was already returned on another phone."
});
