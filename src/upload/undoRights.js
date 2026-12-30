// Who may undo an upload (rules_global.upload_undo point 2): the rights of the upload itself, and what the app asks today
// to delete an item or to correct a delivery. A cost goes back only with set_costs (undoPlan.js); that alone stops nobody.
const NEEDS = Object.freeze({
  items: Object.freeze(["edit_items", "delete_records"]),
  stock: Object.freeze(["edit_items", "receive_stock", "correct_debts"])
});

// The upload of an items file wrote counts only when an item had a quantity, and asked for count_stock only then.
export const undoNeeds = ({ kind, stockEventIds }) => (kind === "items" && stockEventIds.length ? [...NEEDS.items, "count_stock"] : NEEDS[kind]);
