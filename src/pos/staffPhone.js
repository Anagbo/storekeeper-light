// Phone (89, owner only): what the screen reads and what a refused change means. Nothing is cached.
import { ApiError, getAuthState, listStaff } from "../sync/auth.js";
import { planRefusalOf } from "../sync/planRefusal.js";
import { isListedOwner } from "../sync/role.js";
import { getPhoneSellers } from "../sync/sharedPhone.js";
import { posText as t } from "./i18n.js";
import { staffLoadFailure } from "./staff.js";

// The phone's setting and seller list, and the shop's salespersons not yet on that list.
export async function loadPhone(shopId, deviceId, ownerUserId = getAuthState().userId) {
  const [phone, staff] = await Promise.all([getPhoneSellers(shopId, deviceId), listStaff(shopId)]);
  const sellers = (Array.isArray(phone?.sellers) ? phone.sellers : []).filter((seller) => seller?.userId);
  return { shared: Boolean(phone?.shared), sellers, others: notYetListed(staff, sellers, ownerUserId) };
}

export function notYetListed(staff, sellers, ownerUserId) {
  const listed = new Set(sellers.map((seller) => seller.userId));
  return (Array.isArray(staff) ? staff : []).filter((person) => person?.userId && !isListedOwner(person) && person.userId !== ownerUserId && !listed.has(person.userId));
}

// Why 89 could not be shown: "offline", "signIn", "noSalesperson" (404: no salesperson of the shop is
// signed in on this phone) or "failed".
export function phoneLoadFailure(error) {
  if (error instanceof ApiError && error.code === "not_found") return "noSalesperson";
  return staffLoadFailure(error);
}

// Why a change was refused ("offline" = no answer; with the browser online the screen says the server is
// unreachable): "offline", "plan" (not_in_plan, limit_reached) or "failed".
export function phoneChangeFailure(error) {
  if (!(error instanceof ApiError)) return "offline";
  return planRefusalOf(error) ? "plan" : "failed";
}

// The amber notice for a plan refusal. Only limit_reached keeps the "limit" title.
export function phonePlanNotice(error) {
  return planRefusalOf(error) === "limitReached"
    ? { title: t("plan.limitTitle"), line: t("plan.limitReached") }
    : { title: null, line: t("plan.notInPlan") };
}
