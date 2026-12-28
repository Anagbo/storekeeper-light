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
  "choose_palette", "choose_export_look", "invoices", "manage_price_levels", "change_sale_price_level"
]);

// What a salesperson could do before capabilities, and the invoice of a credit sale: also what an older
// reply's role means.
export const SALESPERSON_CAPABILITIES = Object.freeze([
  "sell", "take_debt_payment", "view_today", "view_owed", "manage_customers", "view_items", "receive_stock", "invoices"
]);

const KNOWN = new Set(CAPABILITIES);

// The capabilities of a role, for a reply or a kept account without a list.
export function capabilitiesForRole(role) {
  return role === "owner" ? CAPABILITIES : SALESPERSON_CAPABILITIES;
}

const knownNames = (list) => (Array.isArray(list) ? [...new Set(list.filter((name) => KNOWN.has(name)))] : null);

// The plan part of a session reply as it is kept: capabilities a list of known names, or null when the
// reply has none (an older server: the role decides); planCapabilities the same way, null = not sent
// (planAllows says no); limits whole numbers of 0 or more; planId text.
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
  return { capabilities, limits, planCapabilities, planId };
}

export function isCapability(name) {
  return KNOWN.has(name);
}
