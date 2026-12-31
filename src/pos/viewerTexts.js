// The words only the owner who may only look sees (rules_global.view_only_owner point 10), added to the one list of texts
// when his Home is fetched. Every other word of it is in i18n.js already.
import { addTexts } from "./startTexts.js";

export { posText } from "./i18n.js";

addTexts({
  "viewerHome.loading": "Loading…",
  "viewerHome.lowAndNone": "{low} low · {none} none",
  "viewerHome.profitFromItems": "Profit from items",
  "viewerHome.changes": "Undone and changed",
  "viewerHome.changesToday": "{n} today",
  "viewerHome.changesWeek": "{n} this week",
  "viewerHome.changesMonth": "{n} this month",
  // Undone and changed: the tags, the heads of its table, and the page with nothing on it.
  "changes.saleUndone": "Sale undone",
  "changes.paymentUndone": "Payment undone",
  "changes.itemsReturned": "Items returned",
  "changes.returnUndone": "Return undone",
  "changes.debtCorrected": "Debt corrected",
  "changes.deliveryCorrected": "Delivery corrected",
  "changes.deliveryRemoved": "Delivery removed",
  "changes.stockCounted": "Stock counted",
  "changes.price": "Price changed",
  "changes.cost": "Cost changed",
  "changes.itemDeleted": "Item deleted",
  "changes.customerDeleted": "Customer deleted",
  "changes.restored": "Brought back",
  "changes.profitOff": "Profit and costs turned off",
  "changes.profitOn": "Profit and costs turned on",
  "changes.what": "What",
  "changes.beforeAfter": "Before → after",
  "changes.who": "Who",
  "changes.time": "Time",
  "changes.none": "Nothing undone or changed."
});
