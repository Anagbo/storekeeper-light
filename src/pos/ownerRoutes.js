// What each screen needs (capabilities, src/sync/role.js can()). PosApp sends a person without it Home
// instead, and the Menu and sidebar leave its row out. The pilot owner has every capability; a
// salesperson has none of the OWNER_ONLY_ROUTES ones.
import { createRouteState, POS_ROUTES, startRouteState } from "./routeNames.js";

export const OWNER_ONLY_ROUTES = Object.freeze({
  // Items: changing items and prices (a salesperson views My items and records Stock arrived).
  items: [
    POS_ROUTES.NewItem, POS_ROUTES.EditItem, POS_ROUTES.DeleteItem, POS_ROUTES.HowMuchIsItem,
    POS_ROUTES.YourStarterList, POS_ROUTES.YourStarterListGrouped,
    POS_ROUTES.HowDoYouWantToSell, POS_ROUTES.WhatDoYouSell, POS_ROUTES.MoreCategories,
    POS_ROUTES.ItemDeliveries, POS_ROUTES.UploadItems, POS_ROUTES.UploadStock
  ],
  // Money: what the shop keeps, spends and owes.
  money: [
    POS_ROUTES.MyMoney, POS_ROUTES.MoreDetails, POS_ROUTES.WhatSells, POS_ROUTES.HowMyStockFared,
    POS_ROUTES.CustomersAndSellers, POS_ROUTES.UndoneAndChanged,
    POS_ROUTES.YouOweSuppliers, POS_ROUTES.SpentMoney, POS_ROUTES.StockOnCredit
  ],
  // Stock and debt: counting stock, and adding a debt that is not a sale (also any step with manualDebt).
  stockAndDebt: [POS_ROUTES.CountStock, POS_ROUTES.ManualDebtAmount, POS_ROUTES.ManualDebtSaved],
  // Settings: MoMo, plan and backup (Settings itself stays, for sign-in and sign-out).
  settings: [
    POS_ROUTES.PaymentSettings, POS_ROUTES.MoMoSetup, POS_ROUTES.BackupRestore, POS_ROUTES.MyPlan,
    POS_ROUTES.PlanPayMethod, POS_ROUTES.PlanPayCash, POS_ROUTES.PlanPayMoMo, POS_ROUTES.PlanPayPhone,
    POS_ROUTES.PlanPaymentResult
  ],
  // Staff and devices (82 to 84) and Phone (89): the owner's staff and phones of the open shop.
  staff: [POS_ROUTES.StaffAndDevices, POS_ROUTES.AddSalesperson, POS_ROUTES.StaffMember, POS_ROUTES.StaffPhone],
  // The owners who may only look: adding one, and his page.
  viewers: [POS_ROUTES.AddViewer, POS_ROUTES.ViewerMember],
  // Add a shop (86).
  shops: [POS_ROUTES.AddShop],
  // Settings > Preferences > Prices: the shop's price levels, and one level.
  prices: [POS_ROUTES.PriceLevels, POS_ROUTES.PriceLevel]
});

const MANUAL_DEBT = "add_manual_debt";
const COLLECT = "take_debt_payment";

// Route → the capability it needs. Every owner and salesperson has sell and take_debt_payment; the owner who may only
// look (rules_global.view_only_owner) has neither.
export const ROUTE_CAPABILITIES = Object.freeze({
  ...Object.fromEntries([
    POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.HowManyItem, POS_ROUTES.ReviewAndPay, POS_ROUTES.SplitPayment,
    POS_ROUTES.WhoOwesYou, POS_ROUTES.NewPerson, POS_ROUTES.WhenWillTheyPay, POS_ROUTES.ALittleAtATime
  ].map((route) => [route, "sell"])),
  [POS_ROUTES.CollectPayment]: COLLECT,
  [POS_ROUTES.CollectPayPart]: COLLECT,
  [POS_ROUTES.NewItem]: "edit_items",
  [POS_ROUTES.EditItem]: "edit_items",
  [POS_ROUTES.HowMuchIsItem]: "edit_items",
  [POS_ROUTES.UploadItems]: "edit_items",
  [POS_ROUTES.UploadStock]: "upload_stock",
  [POS_ROUTES.YourStarterList]: "edit_items",
  [POS_ROUTES.YourStarterListGrouped]: "edit_items",
  [POS_ROUTES.HowDoYouWantToSell]: "edit_items",
  [POS_ROUTES.WhatDoYouSell]: "edit_items",
  [POS_ROUTES.MoreCategories]: "edit_items",
  [POS_ROUTES.DeleteItem]: "delete_records",
  [POS_ROUTES.MyMoney]: "view_reports",
  [POS_ROUTES.MoreDetails]: "view_reports",
  [POS_ROUTES.WhatSells]: "view_reports",
  [POS_ROUTES.HowMyStockFared]: "view_reports",
  [POS_ROUTES.CustomersAndSellers]: "view_reports",
  [POS_ROUTES.ItemDeliveries]: "view_reports",
  [POS_ROUTES.UndoneAndChanged]: "view_changes",
  [POS_ROUTES.YouOweSuppliers]: "view_suppliers",
  [POS_ROUTES.SpentMoney]: "record_expenses",
  [POS_ROUTES.StockOnCredit]: "record_expenses",
  [POS_ROUTES.CountStock]: "count_stock",
  [POS_ROUTES.ManualDebtAmount]: MANUAL_DEBT,
  [POS_ROUTES.ManualDebtSaved]: MANUAL_DEBT,
  ...Object.fromEntries(OWNER_ONLY_ROUTES.settings.map((route) => [route, "change_shop_settings"])),
  ...Object.fromEntries(OWNER_ONLY_ROUTES.staff.map((route) => [route, "manage_staff"])),
  ...Object.fromEntries(OWNER_ONLY_ROUTES.viewers.map((route) => [route, "manage_viewers"])),
  [POS_ROUTES.AddShop]: "manage_shops",
  ...Object.fromEntries(OWNER_ONLY_ROUTES.prices.map((route) => [route, "manage_price_levels"])),
  // Everyone's today; a plan without them hides them too.
  [POS_ROUTES.PeopleWhoOweYou]: "view_owed",
  [POS_ROUTES.DebtorDetail]: "view_owed",
  [POS_ROUTES.TodaysTransactions]: "view_today",
  [POS_ROUTES.MyItems]: "view_items",
  [POS_ROUTES.Customers]: "manage_customers",
  [POS_ROUTES.CustomerSignature]: "manage_customers",
  [POS_ROUTES.StockArrived]: "receive_stock"
});

// The capability a screen needs, or null.
export function screenCapability({ current, params }) {
  if (params?.manualDebt === true) return MANUAL_DEBT;
  // The parts of a payment (16): of a sale, or of a collection when it names the debt.
  if (current === POS_ROUTES.SplitPayment && params?.debtId) return COLLECT;
  return ROUTE_CAPABILITIES[current] ?? null;
}

// Where a person starts, and where a screen they may not open ends: Sell, and Home for a person who may not sell
// (rules_global.view_only_owner: without the right sell nobody lands on Sell).
export function startStateFor(allowed, params = {}) {
  return allowed("sell") ? startRouteState(params) : createRouteState(POS_ROUTES.Home);
}

// The state itself when the person may open it, else their start.
export function landingState(routeState, allowed, locked = false) {
  return screenAllowed(routeState, allowed, locked) ? routeState : startStateFor(allowed);
}

// rules_global.owner_lock point 4: closed while the phone is locked. A salesperson's account opens Not sent (79) for
// its own records; on the owner's phone it lists the owner's, with amounts, and offers to dismiss them.
export const closedWhileLocked = (route) => route === POS_ROUTES.NotSent;

// allowed: (name) => boolean, as can() from src/sync/role.js. locked: the owner lock (src/sync/ownerLock.js).
export function screenAllowed(routeState, allowed, locked = false) {
  if (locked && closedWhileLocked(routeState.current)) return false;
  // Upload stock (96) changes prices and receives stock (rules_global.upload_stock point 1): it needs both.
  if (routeState.current === POS_ROUTES.UploadStock && !allowed("receive_stock")) return false;
  const need = screenCapability(routeState);
  return !need || allowed(need);
}

// The Menu and sidebar rows a person sees.
export function rowsFor(rows, allowed) {
  return rows.filter(({ route }) => screenAllowed({ current: route }, allowed));
}
