// Capabilities and plan limits (docs/handoff/contract/capabilities.json, copied to
// tests/fixtures/contract/capabilities.json; a test keeps these lists equal to it). The SERVER decides
// and enforces: every session reply carries `capabilities` (role AND the owner's plan), `limits` and
// `planId`. The app only asks can(name) and limit(name) (src/sync/role.js).
// `planCapabilities` is the owner's plan before the role is applied, the same for everyone in the shop:
// planAllows(name). It never says what the person may do.

export const CAPABILITIES = Object.freeze([
  "sell", "take_debt_payment", "view_today", "view_today_spent", "view_owed", "manage_customers",
  "delete_records", "add_manual_debt", "correct_debts", "view_items", "edit_items", "set_costs",
  "receive_stock", "count_stock", "record_expenses", "view_suppliers", "view_reports", "view_profit",
  "manage_staff", "manage_shops", "change_shop_settings", "acknowledge_attention",
  "choose_palette", "choose_export_look", "invoices", "manage_price_levels", "change_sale_price_level",
  "view_all_shops", "view_changes", "manage_viewers", "upload_stock", "record_returns", "undo_returns"
]);

// What a salesperson could do before capabilities, and the invoice of a credit sale: also what an older
// reply's role means. record_returns (2.5.0) too, but the app offers it only while the shop's switch is on
// (pos/returns/useReturnsSettings.js); undoing a return is the owner's.
export const SALESPERSON_CAPABILITIES = Object.freeze([
  "sell", "take_debt_payment", "view_today", "view_owed", "manage_customers", "view_items", "receive_stock", "invoices",
  "record_returns"
]);

// Owner (view only), role viewer (rules_global.view_only_owner point 3): looking, nothing else. Also what a reply
// without a list means for him: never a salesperson's rights, never "sell".
export const VIEWER_CAPABILITIES = Object.freeze([
  "view_today", "view_today_spent", "view_owed", "view_items", "view_suppliers", "view_reports", "view_profit",
  "view_all_shops", "view_changes"
]);

const KNOWN = new Set(CAPABILITIES);

// The capabilities of a role, for a reply or a kept account without a list.
const ROLE_CAPABILITIES = Object.freeze({ owner: CAPABILITIES, viewer: VIEWER_CAPABILITIES, salesperson: SALESPERSON_CAPABILITIES });
export function capabilitiesForRole(role) {
  return ROLE_CAPABILITIES[role] ?? SALESPERSON_CAPABILITIES;
}

// A list from a server that does not know the new rights yet (or kept from before the update): an owner's list
// without view_all_shops. There upload_stock counts as edit_items does, and view_all_shops as manage_shops does.
// The one place that decides this; without it an owner would lose Upload stock until the server is updated.
const FROM_OLD_RIGHT = Object.freeze({ upload_stock: "edit_items", view_all_shops: "manage_shops" });
function fromOldServer(list) {
  if (list.includes("view_all_shops")) return list;
  const added = Object.keys(FROM_OLD_RIGHT).filter((name) => !list.includes(name) && list.includes(FROM_OLD_RIGHT[name]));
  return added.length ? Object.freeze([...list, ...added]) : list;
}

// The list a person holds, from the list the server sent and the role: a viewer never gets more than looking, also
// from a wrong list. The same array for the same list on every call: useCanCheck (role.js) compares it.
const LIST_OF_ROLE = Object.freeze({
  owner: { made: new WeakMap(), make: fromOldServer },
  viewer: { made: new WeakMap(), make: (list) => Object.freeze(list.filter((name) => VIEWER_CAPABILITIES.includes(name))) }
});
export function capabilitiesHeld(role, list) {
  const rule = LIST_OF_ROLE[role];
  if (!rule) return list;
  if (!rule.made.has(list)) rule.made.set(list, rule.make(list));
  return rule.made.get(list);
}

const knownNames = (list) => (Array.isArray(list) ? [...new Set(list.filter((name) => KNOWN.has(name)))] : null);

// The plan part of a session reply as it is kept: capabilities a list of known names, or null when the
// reply has none (an older server: the role decides); planCapabilities the same way, null = not sent
// (planAllows says no); limits whole numbers of 0 or more; planId text. profitSwitchAt (a viewer's only): when the
// profit switch was last moved, a time in ms; there only when the server sent it (viewerShops.js).
export function planFromReply(reply) {
  const capabilities = knownNames(reply?.capabilities);
  const planCapabilities = knownNames(reply?.planCapabilities);
  const limits = {};
  if (reply?.limits && typeof reply.limits === "object" && !Array.isArray(reply.limits)) {
    for (const [name, value] of Object.entries(reply.limits)) {
      if (Number.isSafeInteger(value) && value >= 0) limits[name] = value;
    }
  }
  const planId = typeof reply?.planId === "string" && reply.planId ? reply.planId : null;
  const { profitSwitchAt } = reply ?? {};
  return { capabilities, limits, planCapabilities, planId, ...(Number.isSafeInteger(profitSwitchAt) && { profitSwitchAt }) };
}

export function isCapability(name) {
  return KNOWN.has(name);
}
