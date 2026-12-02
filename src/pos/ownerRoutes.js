// Salesperson limits: the screens only the owner may open. PosApp sends a salesperson Home instead.
import { POS_ROUTES } from "./routes.js";

export const OWNER_ONLY_ROUTES = Object.freeze({
  // Items: changing items and prices (a salesperson views My items and records Stock arrived).
  items: [
    POS_ROUTES.NewItem, POS_ROUTES.EditItem, POS_ROUTES.DeleteItem, POS_ROUTES.HowMuchIsItem,
    POS_ROUTES.YourStarterList, POS_ROUTES.YourStarterListGrouped,
    POS_ROUTES.HowDoYouWantToSell, POS_ROUTES.WhatDoYouSell, POS_ROUTES.MoreCategories
  ]
});

const OWNER_ONLY = new Set(Object.values(OWNER_ONLY_ROUTES).flat());

export function isOwnerOnlyScreen({ current }) {
  return OWNER_ONLY.has(current);
}
