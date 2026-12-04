// Salesperson limits: the screens only the owner may open. PosApp sends a salesperson Home instead.
import { POS_ROUTES } from "./routes.js";

export const OWNER_ONLY_ROUTES = Object.freeze({
  // Items: changing items and prices (a salesperson views My items and records Stock arrived).
  items: [
    POS_ROUTES.NewItem, POS_ROUTES.EditItem, POS_ROUTES.DeleteItem, POS_ROUTES.HowMuchIsItem,
    POS_ROUTES.YourStarterList, POS_ROUTES.YourStarterListGrouped,
    POS_ROUTES.HowDoYouWantToSell, POS_ROUTES.WhatDoYouSell, POS_ROUTES.MoreCategories
  ],
  // Money: what the shop keeps, spends and owes.
  money: [POS_ROUTES.MyMoney, POS_ROUTES.YouOweSuppliers, POS_ROUTES.SpentMoney, POS_ROUTES.StockOnCredit],
  // Stock and debt: counting stock, and adding a debt that is not a sale (also any step with manualDebt).
  stockAndDebt: [POS_ROUTES.CountStock, POS_ROUTES.ManualDebtAmount, POS_ROUTES.ManualDebtSaved],
  // Settings: MoMo, plan and backup (Settings itself stays, for sign-in and sign-out).
  settings: [
    POS_ROUTES.PaymentSettings, POS_ROUTES.MoMoSetup, POS_ROUTES.BackupRestore, POS_ROUTES.MyPlan,
    POS_ROUTES.PlanPayMethod, POS_ROUTES.PlanPayCash, POS_ROUTES.PlanPayMoMo, POS_ROUTES.PlanPayPhone,
    POS_ROUTES.PlanPaymentResult
  ],
  // Staff and devices (82 to 84): the owner's staff of the open shop.
  staff: [POS_ROUTES.StaffAndDevices, POS_ROUTES.AddSalesperson, POS_ROUTES.StaffMember],
  // Add a shop (86).
  shops: [POS_ROUTES.AddShop]
});

const OWNER_ONLY = new Set(Object.values(OWNER_ONLY_ROUTES).flat());

// The Menu and sidebar rows a person sees.
export function rowsFor(rows, owner) {
  return owner ? rows : rows.filter(({ route }) => !OWNER_ONLY.has(route));
}

export function isOwnerOnlyScreen({ current, params }) {
  return OWNER_ONLY.has(current) || params?.manualDebt === true;
}
