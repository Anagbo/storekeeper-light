// Staff and devices (82, 83, 84; owner only): the server calls the screens make and what their answers
// mean for the owner. Nothing here is cached: every screen asks the server again, and offline it says so.
import { getDevice } from "../db/appDb.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { ApiError, authErrorKind, getAuthState, listDevices, listStaff } from "../sync/auth.js";
import { loadOwnerShops } from "../sync/ownerShops.js";
import { noteShopDeviceCount } from "../sync/engine.js";
import { knownLimit, planRefusalOf } from "../sync/planRefusal.js";
import { isListedOwner, isListedViewer } from "../sync/role.js";
import { posText as t } from "./i18n.js";

// Why the staff could not be shown: "offline" (no answer), "signIn" (this phone is not signed in to the
// shop on the server), or "failed" (the server answered with a refusal or an error).
export function staffLoadFailure(error) {
  const kind = authErrorKind(error);
  if (kind === "offline") return "offline";
  if (kind === "signedOut" || kind === "unauthorized" || kind === "noServer") return "signIn";
  return "failed";
}

// Add a salesperson (84): phone_in_use goes under the Phone field; no answer is the offline line; a plan
// refusal is its own line (planRefusalLine); every other answer is one plain line above the button.
export function addStaffFailure(error) {
  if (!(error instanceof ApiError)) return "offline";
  if (error.code === "phone_in_use") return "phoneInUse";
  if (authErrorKind(error) === "busy") return "busy";
  if (planRefusalOf(error)) return "plan";
  return "failed";
}

// The line under the plan limit notice's title (84, max_salespersons; 86, max_shops). n: the plan's
// limit as the phone knows it, or null.
export function planLimitLine(limitName, n) {
  if (n === null) return t("plan.limitReached");
  if (limitName === "max_shops") return n === 1 ? t("plan.maxShopsOne") : t("plan.maxShops", { n });
  return n === 1 ? t("plan.maxSalespersonsOne") : t("plan.maxSalespersons", { n });
}

// The line for a plan refusal at Add a salesperson (84) or Add a shop (86), or "" for any other failure.
export async function planRefusalLine(error, limitName, { known = knownLimit } = {}) {
  const kind = planRefusalOf(error);
  if (kind === "notInPlan") return t("plan.notInPlan");
  if (kind !== "limitReached") return "";
  return planLimitLine(limitName, await known(limitName));
}

// How many salespersons the owner has across the shops this phone lists (the plan's max_salespersons
// counts all of them). A shop whose list cannot be read adds nothing, so the count is never too high.
export async function countSalespersons(ownerUserId = getAuthState().userId) {
  const { shops } = await loadOwnerShops();
  const lists = await Promise.allSettled(shops.filter((shop) => !shop.parked).map((shop) => listStaff(shop.id)));
  const people = lists.flatMap((list) => (list.status === "fulfilled" && Array.isArray(list.value) ? list.value : []));
  return new Set(people.filter((person) => isSalespersonOf(person, ownerUserId)).map((person) => person.userId)).size;
}

// On a staff list: not the owner whose list it is, and not an owner who may only look (viewer).
export function isSalespersonOf(person, ownerUserId) {
  return Boolean(person?.userId) && !isListedOwner(person) && !isListedViewer(person) && person.userId !== ownerUserId;
}

// Remove (83): no answer is the offline line, any other failure one plain line.
export function removeStaffFailure(error) {
  return error instanceof ApiError ? "failed" : "offline";
}

function startOfDay(ms) {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

// "Last seen today, 17:20" / "Last seen yesterday, 18:05" / "Last seen dd/mm/yyyy".
export function lastSeenText(lastSeenAt, now = Date.now()) {
  if (!Number.isFinite(lastSeenAt)) return t("staff.neverSeen");
  const today = startOfDay(now);
  const seen = startOfDay(lastSeenAt);
  if (seen >= today) return t("staff.lastSeenToday", { time: formatTime(lastSeenAt) });
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (seen >= yesterday.getTime()) return t("staff.lastSeenYesterday", { time: formatTime(lastSeenAt) });
  return t("staff.lastSeenDate", { date: formatDate(lastSeenAt) });
}

// The salespersons of the open shop and the phones they and the owner use (GET /shops/{shopId}/staff and
// GET /devices). Phones of people from other shops are left out; this phone first. The server no longer
// lists a phone the owner removed; one that is only blocked (revokedAt) is kept and says "Blocked".
export async function loadStaffAndPhones(shopId, ownerUserId) {
  const [staff, devices, { deviceId }] = await Promise.all([listStaff(shopId), listDevices(), getDevice()]);
  const people = (Array.isArray(staff) ? staff : []).filter((person) => isSalespersonOf(person, ownerUserId));
  // The phone of an owner who may only look is listed under his own name; he himself is no salesperson.
  const viewers = new Set([
    ...(Array.isArray(staff) ? staff : []).filter(isListedViewer),
    ...(Array.isArray(devices) ? devices : []).flatMap((device) => device?.users ?? []).filter(isListedViewer)
  ].map((person) => person.userId));
  const ids = new Set([ownerUserId, ...people.map((person) => person.userId), ...viewers]);
  const asUser = (user) => ({ userId: user.userId, name: user.userName ?? "", owner: user.userId === ownerUserId, ...(viewers.has(user.userId) && { viewer: true }) });
  const phones = (Array.isArray(devices) ? devices : [])
    .filter((device) => device?.id && (device.id === deviceId || (device.users ?? []).some((user) => ids.has(user.userId))))
    .map((device) => {
      const users = (device.users ?? []).filter((user) => ids.has(user.userId)).map(asUser);
      return {
        id: device.id,
        name: device.name ?? "",
        lastSeenAt: device.lastSeenAt ?? null,
        blocked: Boolean(device.revokedAt),
        shared: Boolean(device.shared),
        sellerCount: device.sellerCount ?? 0,
        thisOne: device.id === deviceId,
        users,
        signedIn: signedInAccount(device, users, asUser)
      };
    })
    .sort((a, b) => (b.thisOne ? 1 : 0) - (a.thisOne ? 1 : 0) || (a.blocked ? 1 : 0) - (b.blocked ? 1 : 0) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0));
  if (Array.isArray(staff) && Array.isArray(devices)) {
    noteShopDeviceCount(shopId, phones.filter((phone) => !phone.blocked).length);
  }
  return { people, phones, staff };
}

// The one account signed in on a phone (signedInUserId; null: nobody). `users` also keeps everyone who
// signed in there before. An older server sends no signedInUserId: then the first of `users`.
function signedInAccount(device, users, asUser) {
  if (device.signedInUserId === undefined) return users[0] ?? null;
  const account = (device.users ?? []).find((user) => user.userId === device.signedInUserId);
  return account ? asUser(account) : null;
}

// The newest phone a salesperson uses (83's Phone row), or null. A phone in use comes before a blocked one.
export function latestDevice(person) {
  const devices = (person?.devices ?? []).filter(Boolean);
  return devices.sort((a, b) => (a.revokedAt ? 1 : 0) - (b.revokedAt ? 1 : 0) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0))[0] ?? null;
}

// "Blocked" in place of "Last seen …" for a phone the owner only blocked.
export function phoneSeenText(device) {
  return device?.blocked || device?.revokedAt ? t("staff.blocked") : lastSeenText(device?.lastSeenAt);
}
